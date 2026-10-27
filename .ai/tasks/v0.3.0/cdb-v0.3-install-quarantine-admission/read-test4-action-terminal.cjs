// One action directory only: at most 16 immediate names, no recursion; <=5 files.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const repo=process.cwd(),project=path.resolve(process.argv[2]),action='557dac20192e44a887958eccab20b40c';
const manager=path.join(process.env.LOCALAPPDATA,'Rice/CodeDB/manager-actions'),dir=path.join(manager,action);
for(let p=dir;;p=path.dirname(p)){assert(!fs.lstatSync(p).isSymbolicLink());if(p===path.dirname(p))break;}
const names=fs.readdirSync(dir,{withFileTypes:true});assert(names.length<=16,'Action name budget exceeded');assert(names.every(n=>n.isFile()&&!n.isSymbolicLink()));
const admitted=names.filter(n=>/^[a-f0-9]{16}\.admitted\.json$/.test(n.name));assert.equal(admitted.length,1,'Ambiguous action stage; stop');
const prefix=admitted[0].name.slice(0,16),records={};
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
for(const name of ['action.json',prefix+'.admitted.json',prefix+'.claim.json',prefix+'.terminal.json',prefix+'.start-failure.json']){
 const p=path.join(dir,name),row={observed_utc:new Date().toISOString(),exists:fs.existsSync(p)};records[name]=row;if(!row.exists)continue;const st=fs.statSync(p);assert(st.size<=4194304&&st.isFile());const b=fs.readFileSync(p);row.bytes=b.length;row.sha256=hash(b);row.value=JSON.parse(b.toString('utf8').replace(/^\uFEFF/,''));assert.equal(row.value.action_id,action);if(name!=='action.json')assert.equal(row.value.stage_id.slice(0,16),prefix);
}
function clean(v){if(typeof v==='string'){let s=v.replaceAll('\\','/');for(const [p,label]of [[project,'<test4-root>'],[repo,'<worktree-root>'],[manager,'<manager-actions-root>']])s=s.replace(new RegExp(p.replaceAll('\\','/').replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'gi'),label);return s.replace(/\b[a-z]:\/[^\r\n"'<>]+/gi,'<machine-path>');}if(Array.isArray(v))return v.map(clean);if(v&&typeof v==='object')return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,/token|secret|password|credential/i.test(k)?'<redacted>':clean(x)]));return v;}
const result=clean({action_id:action,action_directory_name_count:names.length,action_directory_names:names.map(n=>n.name),records});
const output=path.join(repo,'.artifacts/tests/install-handoff/test4-first-install-failure-01/action-terminal.json');const b=JSON.stringify(result,null,2)+'\n';fs.writeFileSync(output,b,{flag:'wx'});
console.log(JSON.stringify({artifact:path.relative(repo,output).replaceAll('\\','/'),sha256:hash(b),records:result.records},null,2));
