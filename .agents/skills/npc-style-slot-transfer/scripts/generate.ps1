<#
.SYNOPSIS
  Run character-to-NPC-sheet pixel style transfer via libtv CLI (Stage 1 Mini chibi, Stage 2 Slot fill, or full Two-Stage pipeline).
.EXAMPLE
  # Recommended Two-Stage workflow (7-head illustration -> 2.5H Mini via Seedream 5.5 -> Pixel NPC slot via Lib Image 2.6 Pro)
  & generate.ps1 -Stage two-stage -Char path/to/0_1.png -SheetRef path/to/ref_A_box.png -Name valkyrie_v1 `
    -CharDesc "blonde braided hair, blue eyes, silver-white winged headgear, white-blue armor, gold sash, white wings, silver-blue lance" `
    -OutDir gen/npc_transfer
.EXAMPLE
  # Stage 2 only (already have a 2.5H Mini ref or running single-stage Mode B with General image V2.1)
  & generate.ps1 -Stage slot -Mode guide -Model "General image V2.1" -Char path/to/0_1.png -SheetRef path/to/ref_B_guide.png `
    -Name valkyrie_b1 -CharDesc "blonde knight with wings and lance" -OutDir gen/npc_transfer
.EXAMPLE
  # Optional Fallback Mode: 4-Column Exploded Parts + Merge (Lib Image 2.6 Pro, 16:9, 2K, high)
  & generate.ps1 -Stage parts-step1 -SheetRef gen/parts/step1_top3.png -Name parts_step1 -Ratio 16:9 -LibQuality high -OutDir gen/parts
  & generate.ps1 -Stage parts-step2 -SheetRef gen/parts/step2_boxed.png -Char gen/mini.png -Name parts_step2 -Ratio 16:9 -LibQuality high -OutDir gen/parts `
    -CharDesc "blonde braided hair, winged headgear, white-blue armor, gold sash, white wings, silver-blue lance"
#>
param(
  [ValidateSet("two-stage", "mini", "slot", "parts-step1", "parts-step2")]
  [string]$Stage = "two-stage",
  [string]$Char = "",                            # source character image path (or nodeKey); optional for 'parts-step1'
  [string]$SheetRef = "",                        # boxed/guided NPC sheet PNG (required except for 'mini')
  [Parameter(Mandatory)] [string]$Name,          # unique canvas node prefix and output file stem
  [ValidateSet("box", "guide")]
  [string]$Mode = "box",                         # 'box' (Mode A red box) or 'guide' (Mode B contour+color blocks)
  [string]$CharDesc = "preserve all hair, face, outfit, armor, accessories, and weapon features faithfully",
  [string]$StyleDesc = "日系手游 2 头身粗实暖深褐描边手绘 Q 版赛璐璐风格、简洁竖椭圆大眼、无像素化马赛克",
  [string]$ExtraRules = "",
  [int]$Rows = 3,
  [int]$Cols = 3,
  [int]$ExistingCount = 8,
  [string]$MiniModel = "Seedream 5.5",           # Stage 1 model (best for 7H -> 2.5H clean chibi compression)
  [string]$Model = "Lib Image 2.6 Pro",          # Stage 2 / parts model (always Lib Image 2.6 Pro for parts-step1/2)
  [string]$Ratio = "3:4",                        # sheet aspect ratio (3:4 for 512x720; 16:9 for parts-step1/2)
  [string]$MiniRatio = "3:4",                    # Stage 1 mini portrait aspect ratio
  [string]$Resolution = "2K",                    # 2K for Lib Image 2.6 Pro / quality=2K for Seedream & General V2.1
  [string]$LibQuality = "medium",                # Lib Image 2.6 Pro quality (low/medium/high)
  [int]$Count = 1,
  [int]$Passes = 1,                              # Iterative multi-pass slot sampling (set 2 for ultra-simplified/lineless styles)
  [string]$MetaFile = "",                        # Optional .meta.json for auto cropping/re-boxing between passes (defaults to <SheetRef>.meta.json)
  [string]$OutDir = ".",
  [int]$X = 600,
  [int]$Y = 0
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$OutputEncoding = [Text.Encoding]::UTF8
$skillRoot = Split-Path -Parent $PSScriptRoot

if (-not (Test-Path ".libtv/project.json")) {
  throw "No .libtv/project.json in $(Get-Location). Run 'libtv project use <canvas-uuid>' first."
}
if (($Stage -ne "mini") -and (-not $SheetRef)) {
  throw "-SheetRef is required when -Stage is '$Stage'."
}
if (($Stage -ne "parts-step1") -and (-not $Char)) {
  throw "-Char is required when -Stage is '$Stage'."
}

function Invoke-Libtv([string[]]$argv, [string]$errFile) {
  $old = $ErrorActionPreference
  $ErrorActionPreference = "Continue"  # libtv writes progress logs to stderr
  try {
    if ($errFile) { (& libtv @argv 2>$errFile) | Out-String }
    else { (& libtv @argv 2>$null) | Out-String }
  } finally {
    $ErrorActionPreference = $old
  }
}

function Upload-Cached([string]$pathOrKey, [int]$posX, [int]$posY) {
  if (($pathOrKey -match '\.(png|jpe?g|webp)$') -and -not (Test-Path $pathOrKey -PathType Leaf)) {
    throw "File not found: $pathOrKey"
  }
  if (-not (Test-Path $pathOrKey -PathType Leaf)) { return $pathOrKey }

  $cacheFile = ".libtv/ref_cache.json"
  $cache = @{}
  if (Test-Path $cacheFile) {
    (Get-Content -Raw $cacheFile | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $cache[$_.Name] = $_.Value }
  }
  $sha = (Get-FileHash -Algorithm SHA1 $pathOrKey).Hash
  if ($cache.ContainsKey($sha)) { return $cache[$sha] }

  $nodeName = "ref_" + [IO.Path]::GetFileNameWithoutExtension($pathOrKey) + "_" + $sha.Substring(0, 6)
  $up = Invoke-Libtv @("upload", $nodeName, "-t", "image", "-f", $pathOrKey, "--x", "$posX", "--y", "$posY") $null
  $k = ($up | ConvertFrom-Json).nodeKey
  if (-not $k) { throw "Upload failed for $pathOrKey : $up" }
  $cache[$sha] = $k
  $cache | ConvertTo-Json | Set-Content -Encoding UTF8 $cacheFile
  Write-Host "[upload] $pathOrKey -> $k"
  return $k
}

function Run-ImageNode(
  [string]$nodeName, [string[]]$leftKeys, [string]$modelName, [string]$ratioVal,
  [string]$promptText, [int]$posX, [int]$posY, [int]$genCount, [string]$outStem
) {
  $cleanPrompt = $promptText -replace '"', "'"  # PS 5.1 breaks embedded double quotes in native argv
  $argv = @("node", "--x", "$posX", "--y", "$posY", "create", $nodeName, "-t", "image")
  foreach ($lk in $leftKeys) { $argv += @("--left", $lk) }
  $argv += @("-s", "model=$modelName", "-s", "modeType=image2image", "-s", "ratio=$ratioVal", "-s", "count=$genCount")

  if ($modelName -like "Lib Image*") {
    $argv += @("-s", "resolution=$Resolution", "-s", "quality=$LibQuality", "-s", "background=opaque", "-s", "output_format=png")
  } elseif ($modelName -like "Seedream*") {
    $argv += @("-s", "quality=$Resolution", "-s", "background=opaque")
  } else {
    # General image V2.1 / others
    $argv += @("-s", "quality=$Resolution")
  }
  $argv += @("--prompt", $cleanPrompt, "--run")

  New-Item -ItemType Directory -Force $OutDir | Out-Null
  $errLog = Join-Path $OutDir "$outStem.stderr.log"
  $rawOut = Invoke-Libtv $argv $errLog
  Set-Content -Encoding UTF8 (Join-Path $OutDir "$outStem.log") $rawOut

  # Parse generated URL(s) from the final "url": [...] block in output JSON
  $ms = [regex]::Matches($rawOut, '"url":\s*\[([^\]]*)\]')
  $urls = @()
  if ($ms.Count) {
    $urls = @([regex]::Matches($ms[$ms.Count - 1].Groups[1].Value, 'https?://[^"\s]+') | ForEach-Object { $_.Value })
  }
  if (-not $urls) {
    throw "Generation failed for $nodeName. Inspect $errLog and $(Join-Path $OutDir "$outStem.log")"
  }

  $savedPaths = @()
  $idx = 0
  foreach ($u in $urls) {
    $idx++
    $fn = if ($urls.Count -eq 1) { "$outStem.png" } else { "${outStem}_$idx.png" }
    $dst = Join-Path $OutDir $fn
    Invoke-WebRequest $u -OutFile $dst
    $resolved = (Resolve-Path $dst).Path
    $savedPaths += $resolved
    Write-Host "[saved] $resolved"
  }
  return $savedPaths
}

$extraBlock = if ($ExtraRules) { $ExtraRules.Trim() } else { "" }

# --- Optional Fallback Mode: 4-Column Exploded Parts + Merge ---
if ($Stage -eq "parts-step1") {
  $sheetKey = Upload-Cached $SheetRef 0 $Y
  $tplP1 = (Get-Content -Raw -Encoding UTF8 (Join-Path $skillRoot "templates/parts4col_step1_prompt.txt")).Trim()
  $pP1 = $tplP1.Replace("{SHEET}", $sheetKey).Replace("{STYLE_DESC}", $StyleDesc).Replace("{EXTRA_RULES}", $extraBlock)
  Write-Host "=== Parts 4-Col Step 1: Generating Parts Breakdowns for Columns 1-3 ($Model) ==="
  $p1Files = Run-ImageNode $Name @($sheetKey) $Model $Ratio $pP1 $X $Y $Count $Name
  $p1Files | ForEach-Object { Write-Output $_ }
  exit 0
}

if ($Stage -eq "parts-step2") {
  $sheetKey = Upload-Cached $SheetRef 0 $Y
  $charKey = Upload-Cached $Char 0 ($Y + 240)
  $tplP2 = (Get-Content -Raw -Encoding UTF8 (Join-Path $skillRoot "templates/parts4col_step2_prompt.txt")).Trim()
  $pP2 = $tplP2.Replace("{SHEET}", $sheetKey).Replace("{CHAR}", $charKey).Replace("{CHAR_DESC}", $CharDesc).Replace("{STYLE_DESC}", $StyleDesc).Replace("{EXTRA_RULES}", $extraBlock)
  Write-Host "=== Parts 4-Col Step 2: Generating Col-4 Parts + Merged Character ($Model) ==="
  $p2Files = Run-ImageNode $Name @($sheetKey, $charKey) $Model $Ratio $pP2 $X $Y $Count $Name
  $p2Files | ForEach-Object { Write-Output $_ }
  exit 0
}

$charKey = Upload-Cached $Char 0 ($Y + 240)

# --- Stage 1: Compress tall character to 2.5H Mini intermediate ---
if ($Stage -eq "mini" -or $Stage -eq "two-stage") {
  $tpl1 = (Get-Content -Raw -Encoding UTF8 (Join-Path $skillRoot "templates/stage1_mini_prompt.txt")).Trim()
  $p1 = $tpl1.Replace("{CHAR}", $charKey).Replace("{CHAR_DESC}", $CharDesc).Replace("{EXTRA_RULES}", $extraBlock)
  $miniName = if ($Stage -eq "mini") { $Name } else { "${Name}_mini" }
  $miniCount = if ($Stage -eq "mini") { $Count } else { 1 }
  Write-Host "=== Stage 1: Generating 2.5H Mini Reference ($MiniModel) ==="
  $miniFiles = @(Run-ImageNode $miniName @($charKey) $MiniModel $MiniRatio $p1 $X ($Y + 240) $miniCount $miniName)
  if ($Stage -eq "mini") {
    $miniFiles | ForEach-Object { Write-Output $_ }
    exit 0
  }
  # Upload generated Mini image as Stage 2 character input
  $charKey = Upload-Cached $miniFiles[0] ($X + 420) ($Y + 240)
  $X = $X + 900
}

# --- Stage 2: Slot-Guided Pixel Style Transfer ---
$sheetKey = Upload-Cached $SheetRef 0 $Y
$tplFile = if ($Mode -eq "guide") { "templates/stage2_slot_guide_prompt.txt" } else { "templates/stage2_slot_box_prompt.txt" }
$tpl2 = (Get-Content -Raw -Encoding UTF8 (Join-Path $skillRoot $tplFile)).Trim()
$p2 = $tpl2.Replace("{SHEET}", $sheetKey).Replace("{CHAR}", $charKey).Replace("{CHAR_DESC}", $CharDesc)
$p2 = $p2.Replace("{ROWS}", "$Rows").Replace("{COLS}", "$Cols").Replace("{EXISTING_COUNT}", "$ExistingCount").Replace("{EXTRA_RULES}", $extraBlock)

Write-Host "=== Stage 2 (Pass 1): Generating Slot Transfer ($Model, mode=$Mode) ==="
$p1Count = if ($Passes -gt 1) { 1 } else { $Count }
$p1Stem = if ($Passes -gt 1) { "${Name}_pass1" } else { $Name }
$finalFiles = @(Run-ImageNode $p1Stem @($sheetKey, $charKey) $Model $Ratio $p2 $X $Y $p1Count $p1Stem)

# --- Optional Iterative Multi-Pass Sampling (Pass 2..N) ---
if ($Passes -gt 1) {
  $metaPath = $MetaFile
  if (-not $metaPath -and (Test-Path $SheetRef -PathType Leaf)) {
    $candMeta = [IO.Path]::ChangeExtension($SheetRef, ".meta.json")
    if (Test-Path $candMeta -PathType Leaf) { $metaPath = $candMeta }
  }
  if (-not $metaPath) {
    throw "-Passes $Passes requires a .meta.json (from make_slot_ref.py) or explicit -MetaFile."
  }
  $prepScript = Join-Path $skillRoot "scripts/prep_next_pass.py"
  $tplNext = (Get-Content -Raw -Encoding UTF8 (Join-Path $skillRoot "templates/stage2_slot_pass2_prompt.txt")).Trim()
  $curSheetFile = $finalFiles[0]

  for ($pass = 2; $pass -le $Passes; $pass++) {
    $nextCharPath = Join-Path $OutDir "${Name}_pass$($pass-1)_char.png"
    $nextBoxPath  = Join-Path $OutDir "${Name}_pass${pass}_boxed.png"
    & python $prepScript --input $curSheetFile --meta $metaPath --out-char $nextCharPath --out-sheet $nextBoxPath
    if ($LASTEXITCODE -ne 0) { throw "prep_next_pass.py failed before Pass $pass" }

    $nextSheetKey = Upload-Cached $nextBoxPath ($X + ($pass - 1) * 900) $Y
    $nextCharKey  = Upload-Cached $nextCharPath ($X + ($pass - 1) * 900) ($Y + 240)
    $pNext = $tplNext.Replace("{SHEET}", $nextSheetKey).Replace("{CHAR}", $nextCharKey).Replace("{CHAR_DESC}", $CharDesc)
    $pNext = $pNext.Replace("{STYLE_DESC}", $StyleDesc).Replace("{ROWS}", "$Rows").Replace("{COLS}", "$Cols").Replace("{EXISTING_COUNT}", "$ExistingCount").Replace("{EXTRA_RULES}", $extraBlock)

    $passStem = if ($pass -eq $Passes) { $Name } else { "${Name}_pass${pass}" }
    $passCount = if ($pass -eq $Passes) { $Count } else { 1 }
    Write-Host "=== Stage 2 (Pass $pass/$Passes): Recursive Style Deepening ($Model) ==="
    $finalFiles = @(Run-ImageNode $passStem @($nextSheetKey, $nextCharKey) $Model $Ratio $pNext ($X + ($pass - 1) * 900 + 480) $Y $passCount $passStem)
    $curSheetFile = $finalFiles[0]
  }
}

$finalFiles | ForEach-Object { Write-Output $_ }
