import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, existsSync } from "node:fs"
import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { parseArgs } from "node:util"
import { buildingOccupiedCells, scaledBuildingFootprint } from "../../../../game-archive/shared/battlefield.mjs"
import { footprintError, scaledCells } from "../../../../game-archive/shared/footprint.mjs"

const {values:args} = parseArgs({ options:Object.fromEntries(
  ["map","asset","instance","plan","sheet","out"].map(k=>[k,{type:"string"}])) })
if (!args.map || !args.asset || !args.out) throw Error("需要 --map 战场JSON --asset 建筑ID --out 输出目录，可选 --instance 实例ID --plan 方案JSON --sheet 图集")
const read = path => JSON.parse(readFileSync(path,"utf8"))
const root = fileURLToPath(new URL("../../../../game-archive/game_data/",import.meta.url))
const raw = read(args.map), doc = raw.document ?? raw, id = args.asset
if (!doc.rows) Object.assign(doc,read(join(dirname(args.map),"blocks.json")))
const asset = doc.user_assets[id]
if (asset?.kind !== "building") throw Error("地图快照中未找到该建筑")
const instances = doc.buildings.filter(b=>b.asset_id===id)
const entry = instances.find(b=>!args.instance || b.instance_id===args.instance)
if (!entry) throw Error("地图中未找到该建筑实例")
const path = args.sheet ?? [resolve(dirname(args.map),asset.image),join(root,"assets/blobs",asset.sha256.slice(0,2),asset.sha256)].find(existsSync)
if (!path) throw Error("未找到图集，请用 --sheet 指定")
const png = readFileSync(path)
if (createHash("sha256").update(png).digest("hex")!==asset.sha256) throw Error("图集与地图快照 SHA-256 不符")
const plan = args.plan ? read(args.plan) : {}
if (plan.asset && plan.asset!==id) throw Error("方案素材不匹配")
const footprints = Object.fromEntries(Object.entries(doc.user_assets).map(([k,a])=>[k,a.render?.footprint]))
const units = ["playerUnits","enemyUnits","npcUnits"].flatMap(side=>doc[side]??[])
for (const wave of doc.reinforcements??[]) units.push(...wave.positions)
const key = p=>p.join(",")
function inspect(render, moves=[]) {
  const fp = render.footprint
  if (![fp.w,fp.h].every(n=>Number.isInteger(n)&&n>=1&&n<=8) || footprintError(fp)) throw Error(footprintError(fp) || "占地宽高无效")
  if (render.pivot_space!=="frame" || !(render.ground_width_px>0) || !(render.scale>0) || render.interior?.enabled)
    throw Error("仅支持已校准 frame 锚点的室外建筑")
  const occupants=structuredClone(units)
  for(const {name,from,to} of moves){
    const i=(doc.npcUnits??[]).findIndex(u=>u.name===name && key([u.x,u.y])===key(from))
    if(i<0) throw Error("未找到待移动 NPC "+name)
    Object.assign(occupants[(doc.playerUnits?.length??0)+(doc.enemyUnits?.length??0)+i],{x:to[0],y:to[1]})
  }
  const conflicts = [], heights = new Map((doc.block_layout?.cells??[]).map(c=>[key([c.x,c.y]),c.empty?null:c.z]))
  const lookup = {...footprints,[id]:fp}, taken = new Map()
  for(const b of doc.buildings.filter(b=>b.asset_id!==id))
    for(const cell of buildingOccupiedCells(b,lookup)) taken.set(key(cell),b.instance_id)
  for(const b of instances){
    const levels = new Set()
    for(const cell of buildingOccupiedCells(b,lookup)){
      const [x,y]=cell, k=key(cell)
      const issue = reason=>conflicts.push({instance:b.instance_id,cell,reason})
      if(!doc.rows[y]?.[x] || heights.get(k)===null) issue("越界或空洞")
      else levels.add(heights.get(k)??doc.block_layout?.default_z??0)
      if(taken.has(k)) issue("重叠 "+taken.get(k))
      taken.set(k,b.instance_id)
      for(const u of occupants) if(u.x===x && u.y===y) issue("单位 "+(u.name??u.asset_id??"增援"))
    }
    if(levels.size>1) conflicts.push({instance:b.instance_id,reason:"地基跨高度，需在场景复核"})
  }
  for(const {name,to} of moves){
    const [x,y]=to, t=doc.legend[doc.rows[y]?.[x]]
    if(!t || ["water","wall"].includes(t) || heights.get(key(to))===null || taken.has(key(to)) ||
      occupants.filter(u=>u.x===x && u.y===y).length>1) conflicts.push({cell:to,reason:name+" 新位置不可用"})
  }
  const size=scaledBuildingFootprint(fp,entry.scale)
  const step=render.ground_width_px/((size.w+size.h)*render.scale*(entry.scale??1))
  const views=Array.from({length:4},(_,q)=>{
    const r=(entry.rotation-q+4)%4
    const w=r%2?size.h:size.w, h=r%2?size.w:size.h
    const cells=scaledCells(id,fp,size,r)
    const points=(plan.contacts?.[(4-r)%4]??[]).map(([x,y])=>{
      const u=(x-render.pivot.x*512)/step/2, v=(y-render.pivot.y*512)/step
      const cell=[Math.round((w-1)/2+v+u),Math.round((h-1)/2+v-u)]
      return {x,y,cell,hit:cells.some(c=>key(c)===key(cell))}
    })
    return {q,frame:(4-r)%4,w,h,cells,points}
  })
  return {render,step,views,conflicts,moves}
}
const current=inspect(asset.render)
const proposed=plan.render?inspect({...asset.render,...plan.render},plan.npcMoves):null
const report={asset:id,instance:entry.instance_id,sha256:asset.sha256,current,proposed}
const out=resolve(args.out)
mkdirSync(out,{recursive:true})
const tmp=mkdtempSync(join(tmpdir(),"shadow-"))
try {
  const html=readFileSync(new URL("./preview.html",import.meta.url),"utf8")
    .replace("__DATA__",()=>JSON.stringify(report).replaceAll("<","\\u003c"))
    .replace("__SHEET__",png.toString("base64"))
  const file=join(tmp,"view.html")
  writeFileSync(file,html)
  const chrome=process.env.CHROME_BIN || (process.platform==="darwin"?"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome":"google-chrome")
  const result=execFileSync(chrome,["--headless","--disable-background-networking","--user-data-dir="+tmp,"--dump-dom",pathToFileURL(file).href],
    {encoding:"utf8",maxBuffer:32000000,stdio:["ignore","pipe","pipe"],timeout:30000})
  const images=[...result.matchAll(/<output id="(views|compare)">data:image\/png;base64,([^<]+)<\/output>/g)]
  if(images.length!==1+Number(!!proposed)) throw Error("绘图失败，请确认图集为 2048×512 四向图")
  for(const [,name,bytes] of images) writeFileSync(join(out,name+".png"),Buffer.from(bytes,"base64"))
  writeFileSync(join(out,"report.json"),JSON.stringify(report,null,2))
  for(const [label,item] of Object.entries({current,proposed})) if(item){
    const points=item.views.flatMap(v=>v.points)
    console.log(label,item.views[0].cells.length,"格",points.length?"接地点命中 "+points.filter(p=>p.hit).length+"/"+points.length:"未标注接地点",item.conflicts)
  }
} finally {rmSync(tmp,{recursive:true,force:true})}
