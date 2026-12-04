#!/bin/bash
# Batch: upload reference → Seedream 5.5 image node (16:9, transparent) → download.
export PATH="$HOME/.libtv:$PATH"
cd /Users/Zhuanz/Documents/pixel_world/gen/new || exit 1
mkdir -p turnarounds

PROMPT_TEMPLATE='Character reference sheet of the character in {{Node "ref-SLUG"}}, horizontal 16:9 layout, fully transparent background. LEFT third: one front-facing upper-body (waist-up) portrait of the character, centered in its area. RIGHT two-thirds: full-body turnaround of the same character — front view, side profile view, and back view — standing in a neutral relaxed A-pose, evenly spaced left to right, identical scale, feet on the same baseline. Keep face, hairstyle, body type, outfit, armor, colors and props exactly identical to the reference image. Keep the same art style and line quality as the reference. No text, no labels, no frame, no ground shadow, no background elements.'

# slug|file
LIST="
imperial-officer|karintanjya1_a_composed_young_imperial_officer_in_his_early_twe_1b68e165-1_1b68e165-1bf2-4cb4-8564-fdf1ead72085.png
young-crusader|karintanjya1_a_devout_conflicted_young_crusader_in_his_late_tee_e8afb9f6-8_e8afb9f6-85d1-40a0-813d-f0855ceac837.png
ash-folk-berserker|karintanjya1_a_feral_ash-folk_berserker_in_his_twenties_full_bo_ecf7ce8e-7_ecf7ce8e-7210-4a65-8527-b4f94b4ee080.png
veteran-shieldbearer|karintanjya1_a_grim_burly_veteran_shield-bearer_in_his_late_for_d892f1cd-3_d892f1cd-3f11-4e43-a70b-bcab16399276.png
worldweary-priest|karintanjya1_a_kindly_world-weary_priest_in_his_fifties_full_bo_c78e7591-3_c78e7591-3c2b-4874-b763-cf169ae19bbf.png
aristocratic-knight|karintanjya1_a_proud_aristocratic_knight_in_his_late_twenties_f_49b02945-4_49b02945-4e83-4bb3-a32a-fc3b60838840.png
mercenary-archer|karintanjya1_a_sardonic_mercenary_archer_in_his_early_thirties__de10a0ad-3_de10a0ad-358b-4681-b4e9-6b93c91f0570.png
young-swordsman|karintanjya1_a_sharp-tongued_young_swordsman_in_his_early_twent_7323f4fb-4_7323f4fb-4991-48ec-8b97-4f0f1f4b2509.png
pegasus-knight|karintanjya1_a_spirited_young_pegasus_knight_woman_full_body_sl_566f6429-5_566f6429-594e-4f7c-817d-4841c131e91d.png
knight-officer|karintanjya1_a_stern_disciplined_knight_officer_in_his_mid-twen_128a083f-1_128a083f-1d79-4906-8e39-1552320db45d.png
young-thief|karintanjya1_a_streetwise_young_thief_in_his_late_teens_full_bo_8823fbac-0_8823fbac-0d5b-493b-aad3-5d0c068c77d2.png
elf-woman|karintanjya1_a_wary_young_elf_woman_full_body_slender_build_ver_ebf7ca4e-9_ebf7ca4e-939b-442e-b601-d3aa9cb6991d.png
elderly-pontiff|karintanjya1_an_elderly_theocratic_pontiff_in_his_late_sixties__bbd9da0f-0_bbd9da0f-0bb8-433b-85c8-43136eb0aaa7.png
iron-willed-emperor|karintanjya1_an_iron-willed_emperor_in_his_fifties_full_body_ta_39268aeb-7_39268aeb-7490-4e9c-8916-08b35fa75420.png
"

i=0
echo "$LIST" | while IFS='|' read -r slug file; do
  [ -z "$slug" ] && continue
  i=$((i+1)); y=$((i*420))
  echo "=== $slug"
  prompt="${PROMPT_TEMPLATE/SLUG/$slug}"
  if [ -f "turnarounds/$slug-三视图.png" ]; then echo "skip (exists)"; continue; fi
  up=$(libtv upload "ref-$slug" -t image -f "$file" --x 0 --y "$y" </dev/null) || { echo "UPLOAD FAIL $slug"; continue; }
  res=$(libtv node --x 520 --y "$y" create "$slug-三视图" -t image --left "ref-$slug" \
    -s "model=Seedream 5.5" -s modeType=image2image -s ratio=16:9 -s background=transparent -s quality=2K -s count=1 \
    --prompt "$prompt" --run </dev/null) || { echo "GEN FAIL $slug"; continue; }
  st=$(echo "$res" | jq -r 'select(.nodeKey) | .status' | tail -1)
  if [ "$st" != "2" ]; then echo "GEN STATUS $st $slug"; continue; fi
  libtv download -n "$slug-三视图" -o turnarounds --watermark false </dev/null >/dev/null 2>&1 || libtv download -n "$slug-三视图" -o turnarounds --watermark true </dev/null >/dev/null 2>&1 || echo "DOWNLOAD FAIL $slug"
  ls -la "turnarounds/$slug-三视图.png" 2>/dev/null && sips -g pixelWidth -g pixelHeight -g hasAlpha "turnarounds/$slug-三视图.png" | tail -3 | tr '\n' ' '; echo
done
echo "=== DONE"
