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
p="以 {{Node "+a+"}} 为原图，保持6行8列位置和原图尺寸完全不动，仅编辑中间有红线的第3、4行16格，把每格的木偶原地换装为第一行的黑发银甲主角，完全擦掉红框。每格锁死木偶的骨架、重心、双脚、肩膀和两个拳头的准确坐标，逐格照着木偶描，严禁改变姿势，重复姿势必须一模一样。参考 {{Node "+b+"}} 每一格的空手骨架，近侧整条银色手臂横放在胸前，握拳，手背朝上，所有人物双手空空。不要添加任何道具或剑刃，成图不画剑不画武器不画特效。关键动作是近侧右臂从画面左侧肩甲出发横跨胸甲前方盖住胸口伸向画面右侧，远侧手收在其下，绝不能换成远手出拳。第3行第4到6格右手在画面左后方蓄力，第3行最后两格至第4行前5格近侧手臂横向遮挡胸口、双腿弓步，严格照着对应格的木偶动作，禁止直立。第4行最后两格回到初始姿态。沿用第一行同样大小的深蓝黑刘海头部小眼睛银色盔甲手套蓝色金边衣摆棕腰带钢靴，同样像素颗粒、深色单像素轮廓，纯白无阴影。上下四行保持原样。"
(d/'prompt.txt').write_text(p)
f=d/'job.key'
if not f.exists():f.write_text(key(call('node','--x','480','--y','60','create','hero_rows_fill_'+str(int(time.time())),'-t','image','-s','model=Lib Image 2.6 Pro','-s','modeType=image2image','-s','ratio=4:3','--left',a,'--left',b,'--prompt',p,'-s','resolution=2K','-s','quality=high','-s','background=opaque','-s','output_format=png')))
print(f.read_text(),flush=True)
r=call('node',f.read_text(),'--run')
urllib.request.urlretrieve(r['data']['url'][0],d/'result.png')
