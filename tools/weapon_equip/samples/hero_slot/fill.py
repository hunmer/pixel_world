import sys,os,urllib.request,pathlib,time
sys.path.insert(0,'.agents/skills/octopath-sprite-sheet-72/scripts')
from transfer import run_libtv
d=pathlib.Path(__file__).parent
def call(*args):return run_libtv(['libtv',*args,'-g','g-mbZY5V4QQY'],os.getcwd())
def key(r):return r.get('newNodeKey') or r['nodeKey']
def upload(n,y):
 f=d/(n+'.key')
 if not f.exists():f.write_text(key(call('upload','hero_slot_'+n,'-f',str(d/(n+'.png')),'--x','60','--y',y)))
 return f.read_text()
a,b=upload('ref_box','60'),upload('pose','500')
p=pathlib.Path('.agents/skills/sprite-style-transfer/templates/stage2_slot_box_prompt.txt').read_text().replace('{SHEET}',a).replace('{CHAR}',b).replace('{EXISTING_COUNT}','8').replace('{ROWS}','3').replace('{COLS}','3').replace('的角色。','的姿势。九格是同一个黑发银甲角色的连续动作，第二张仅提供肢体姿势，禁止采用其外形和色彩。').replace('{CHAR_DESC}','完全复制中排左边小人的头发、脸和眼睛像素、银色肩甲胸甲手甲、深蓝金边下摆、棕腰带、银靴。').replace('{EXTRA_RULES}','仅补正中心一格，头和左右两格一样大，脚底对齐。朝画面右侧的四分之三视角，前腿弯曲后腿向左蹬地，身体前倾，角色右手戴银色手甲横挥到画面右侧，空握拳，左手收回。无武器无道具无光效无阴影无文字。红框完全消失。')
(d/'prompt.txt').write_text(p)
f=d/'job.key'
if not f.exists():f.write_text(key(call('node','--x','480','--y','60','create','hero_center_fill_'+str(int(time.time())),'-t','image','-s','model=Lib Image 2.6 Pro','-s','modeType=image2image','-s','ratio=1:1','--left',a,'--left',b,'--prompt',p,'-s','resolution=2K','-s','quality=high','-s','background=opaque','-s','output_format=png')))
print(f.read_text(),flush=True)
r=call('node',f.read_text(),'--run')
urllib.request.urlretrieve(r['data']['url'][0],d/'result.png')
