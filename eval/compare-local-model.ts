import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {identifyFromFrames} from '../src/services/identify.js';
const model=process.argv[2]??'gemma3:4b';const context=Number(process.argv[3]??4096);
process.env.IDENTIFICATION_PROVIDER='ollama';process.env.OLLAMA_MODEL=model;
const original=globalThis.fetch;
let metrics:Record<string,unknown>={};
globalThis.fetch=async(input,init)=>{
 if(String(input).endsWith('/api/chat')){
  const body=JSON.parse(String(init?.body));body.options.num_ctx=context;body.keep_alive='5m';
  const response=await original(input,{...init,body:JSON.stringify(body)});
  if(response.ok){const data=await response.clone().json();metrics={loadSeconds:data.load_duration/1e9,promptTokens:data.prompt_eval_count,outputTokens:data.eval_count};}
  return response;
 }
 return original(input,init);
};
const cases=[
 {id:'india-story',dir:'tmp/accuracy',prefix:'frame-',truth:'user-confirmed',expected:'The India Story',year:2026},
 {id:'rejected-unfaithful',dir:'tmp/ollama-eval/rejected-unfaithful',prefix:'',truth:'user-rejected',excluded:'Unfaithful'},
 {id:'pain-and-gain',dir:'tmp/debug-De4DGT5OFe-',prefix:'',truth:'provisional'},
 {id:'narnia',dir:'tmp/debug-DezDOY_u0bH',prefix:'',truth:'provisional'},
 {id:'historical-185',dir:'tmp/debug-Deyq4Zvt7Oc',prefix:'',truth:'unknown'},
 {id:'cupertino',dir:'tmp/second-clip',prefix:'frame-',truth:'caption-corroborated'},
];
const results=[];
for(const c of cases){
 const started=Date.now();metrics={};
 try{
  const frames=await Promise.all([0,1,2,3,4].map(async i=>({base64:(await readFile(`${c.dir}/${c.prefix}${i}.jpg`)).toString('base64'),mediaType:'image/jpeg' as const})));
  const result=await identifyFromFrames(frames);
  const title=result.candidates[0]?.title??null;
  const normalise=(s:string)=>s.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
  const evaluation=c.expected ? (result.identified&&title&&normalise(title)===normalise(c.expected)&&result.candidates[0]?.year===c.year?'correct':result.identified?'wrong':'abstained') : c.excluded ? (result.identified&&title&&normalise(title)===normalise(c.excluded)?'repeated-rejected-title':result.identified?'different-unverified-title':'abstained') : 'unscored';
  const entry={case:c.id,labelStatus:c.truth,evaluation,seconds:(Date.now()-started)/1000,metrics,result};results.push(entry);console.log(JSON.stringify(entry));
 }catch(e){const entry={case:c.id,error:(e as Error).message,seconds:(Date.now()-started)/1000};results.push(entry);console.log(JSON.stringify(entry));}
 await mkdir('tmp/ollama-eval/results',{recursive:true});
 await writeFile(`tmp/ollama-eval/results/${model.replace(/[^a-z0-9-]/gi,'-')}-${context}.json`,JSON.stringify({model,context,cases:results},null,2));
}
