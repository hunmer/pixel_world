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
a,b=upload('rows','60'),upload('guide','500')
p='以 {{Node '+a+'}} 为底图进行局部填空，严格维持8列6行等宽等高白底精灵图，保留第1、2、5、6行所有原图不变。只填第3、4行的16个红框，每框一个完整的原图黑发银甲主角，完成后擦掉所有红线。动作严格逐格临摹 {{Node '+b+'}}，参考图上排8个姿势一一对应第3行，下排8个姿势一一对应第4行。第二张仅参考肢体骨架，绝对不要画出素体。16格是同一次向画面右边挥剑的连续动画，武器由游戏另行挂载，画面里绝对空手无武器无特效。角色右手是近镜头侧、起初位于画面左侧戴银色手甲的一只，始终握紧，绝不换手。第三行先待机随后压低重心，右手后拉蓄势，转腰向右横挥，跨步展开；第四行前几帧保持右臂横过胸前伸向右方的随挥姿态，然后回收站稳，末帧回到第一帧。复制原图的黑蓝像素刘海、小眼睛、圆银肩甲、深蓝金边衣摆和银靴，严格复制上方角色像素块大小与头身比，原角色站立高度占格高58%，头宽占格宽26%，脚底在每格高度82%处，四周留白。无文字无地面无阴影。'
(d/'prompt.txt').write_text(p)
f=d/'job.key'
if not f.exists():f.write_text(key(call('node','--x','480','--y','60','create','hero_rows_fill_'+str(int(time.time())),'-t','image','-s','model=Lib Image 2.6 Pro','-s','modeType=image2image','-s','ratio=4:3','--left',a,'--left',b,'--prompt',p,'-s','resolution=2K','-s','quality=high','-s','background=opaque','-s','output_format=png')))
print(f.read_text(),flush=True)
r=call('node',f.read_text(),'--run')
urllib.request.urlretrieve(r['data']['url'][0],d/'result.png')
