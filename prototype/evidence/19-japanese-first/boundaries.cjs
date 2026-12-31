// Independent hand-written text probes for a development-only punctuation hypothesis.
// Each entry has required pieces of meaning, never passed to the model.
const items=[
 ['空港に到着して荷物を受け取らなければなりません。',['机场','行李']],
 ['ここで下車して次のバスに乗らなければなりません。',['下车','巴士|公交|公共汽车','下一|下班']],
 ['会場に到着してすぐに受付を済ませなければなりません。',['会场|现场','立即|马上|立刻|尽快','登记|报到|签到|接待']],
 ['パスワードを変更して新しいアカウントを作成しなければなりません。',['密码','新','账号|账户|帐号']],
 ['医師に相談して薬の量を決めなければなりません。',['医生|医师','剂量|药量|用量']],
 ['事前に予約してから窓口で切符を受け取らなければなりません。',['提前|事先','预订|预约|订票','窗口|柜台','票']],
 ['身分証を提示して入館の許可を得なければなりません。',['身份','许可|允许|批准|授权|同意']],
 ['作業を中断して安全な場所に避難しなければなりません。',['停止|中断|暂停|停下','安全','避难|撤离|躲避|疏散|转移|逃']],
 ['ファイルを保存してから電源を切らなければなりません。',['保存','文件','电源|关机']],
 ['一度帰国して新しいビザを申請しなければなりません。',['回国|归国|返回','新','签证']]
]
const {join}=require('node:path')
const {load}=require('../13-ready/load.cjs')
const {LlamaTranslator}=load('translation/LlamaTranslator')
const {BundledEngine}=load('BundledEngine')
const {invalidJapaneseTranslation}=load('pipeline/Japanese')
async function run(profile){
 const engine=new BundledEngine(join(__dirname,'work','next-pilot13-'+profile),()=>{throw Error('server exited')})
 try{
   const {url,apiKey}=await engine.start()
   const base=new LlamaTranslator(url,{apiKey,sourceLanguage:'ja'})
   const retry=new LlamaTranslator(url,{apiKey,japaneseFallback:true})
   for(const [id,[text,terms]] of items.entries()){
     for(const marked of (id%2?[true,false]:[false,true])){
       const source=marked?text.replace(/([一-鿿]{2,}して)(?=[ぁ-んァ-ヶ一-鿿])/g,'$1、'):text
       const attempts=[]
       let output=''
       for(const model of [base,retry]){
         const reply=await model.translate(source)
         attempts.push(reply)
         if(reply&&/[一-鿿]/.test(reply)&&!invalidJapaneseTranslation(source,reply)){output=reply;break}
       }
       const matches=terms.map(t=>new RegExp(t).test(output))
       console.log(JSON.stringify({id,profile,marked,source,attempts,output,terms,matches}))
     }
   }
 }finally{await engine.stop()}
}
run('0.8B').then(()=>run('2B')).catch(e=>{console.error(e);process.exitCode=1})
