// Offline only: copy one fixed reviewed baseline and overlay this task's exact
// JS write list. No child/addon/helper is loaded; all binary bytes are preserved.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonical, hashBytes } from './codedb-session-contract.mjs';
import { selectBackendRelease } from './codedb-session-backend-release.mjs';

export const COLD_START_RELEASE_ID = 'local-c-product-normal-cold-start-20261118';
export const COLD_START_OVERLAYS = Object.freeze([
  'Tools~/codedb-session-authority.mjs',
  'Tools~/codedb-session-startup-admission.mjs',
  'Tools~/codedb-session-owner-control.mjs',
  'Tools~/codedb-session-editor-owner-control.mjs',
  'Tools~/codedb-session-editor-main.mjs',
  'Tools~/codedb-session-retained-history.mjs',
  'Tools~/codedb-session-editor-launch-v3.mjs'
]);
const BASE_PIN='793268bf1e7a50791a39787579627729cb7b2ad1e22cfac7129309677ece149d';
const fail=code=>{throw Object.assign(new Error(code),{code});};
const row=(relative,bytes)=>({path:relative,bytes:bytes.length,sha256:hashBytes(bytes)});
function copy(source,destination){fs.mkdirSync(path.dirname(destination),{recursive:true});fs.copyFileSync(source,destination,fs.constants.COPYFILE_EXCL);}

export function prepareProductColdStartRelease({root,outputRoot}={}) {
  root??=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
  outputRoot??=path.join(root,'.artifacts/codedb/product-entry-20261118/runtime/cold-start-01/release-01');
  if(fs.existsSync(outputRoot))fail('FRESH_OUTPUT_REQUIRED');
  const baseline=path.join(root,'.artifacts/codedb/mainline-unity-candidate-20261117/successor-12/backend-bundle');
  const manifestBytes=fs.readFileSync(path.join(baseline,'backend-release.json'));
  if(hashBytes(manifestBytes)!==BASE_PIN)fail('BASELINE_PIN_MISMATCH');
  const selected=selectBackendRelease({root:baseline,manifestBytes,manifestSha256:BASE_PIN});
  for(const member of selected.files){const actual=fs.readFileSync(member.absolute);if(actual.length!==member.bytes||hashBytes(actual)!==member.sha256)fail('BASELINE_MEMBER_MISMATCH');}
  const bundle=path.join(outputRoot,'backend-bundle');fs.mkdirSync(bundle,{recursive:true});
  const overlays=new Set(COLD_START_OVERLAYS),sources=[];
  for(const member of selected.files){if(overlays.has(member.path))continue;copy(member.absolute,path.join(bundle,member.path));if(member.path.endsWith('.mjs')||member.path.endsWith('.json'))sources.push(row(member.path,fs.readFileSync(member.absolute)));}
  const overlayRows=[];
  for(const relative of COLD_START_OVERLAYS){const source=path.join(root,'com.rice.ai-codedb',relative),stat=fs.lstatSync(source);if(!stat.isFile()||stat.isSymbolicLink())fail('SOURCE_NOT_ORDINARY');
    const bytes=fs.readFileSync(source);copy(source,path.join(bundle,relative));const item=row(relative,bytes);sources.push(item);overlayRows.push(item);}
  sources.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
  const manifest={...structuredClone(selected.manifest),release_id:COLD_START_RELEASE_ID,sources,source_sha256:hashBytes(Buffer.from(canonical(sources)))};
  const nextBytes=Buffer.from(canonical(manifest)),pin=hashBytes(nextBytes);
  fs.writeFileSync(path.join(bundle,'backend-release.json'),nextBytes,{flag:'wx'});
  const next=selectBackendRelease({root:bundle,manifestBytes:nextBytes,manifestSha256:pin});
  for(const member of next.files){const bytes=fs.readFileSync(member.absolute);if(bytes.length!==member.bytes||hashBytes(bytes)!==member.sha256||fs.statSync(member.absolute).nlink!==1)fail('NEW_RELEASE_MEMBER_MISMATCH');}
  // Check actual static import closure without executing the packaged entry.
  for(const member of next.sources.filter(r=>r.path.endsWith('.mjs'))){const text=fs.readFileSync(member.absolute,'utf8');for(const match of text.matchAll(/(?:from\s*|import\s*\(|new URL\()\s*['"](\.[^'"]+\.(?:mjs|json))['"]/g)){
    const target=path.posix.normalize(path.posix.join(path.posix.dirname(member.path),match[1]));if(!next.sources.some(r=>r.path===target))fail('SOURCE_CLOSURE_MISSING');}}
  const result={schema:'codedb-product-cold-start-release/v1',status:'OFFLINE_LOCAL_RELEASE_PREPARED_NOT_ACTIVATED',
    release_id:manifest.release_id,manifest_sha256:pin,bundle_root:bundle,baseline_manifest_sha256:BASE_PIN,
    overlay_sources:overlayRows,member_count:next.files.length,binary_artifacts_unchanged:true,old_bundle_unchanged:true,
    real_backend:false,real_unity:false,native_build:false};
  fs.writeFileSync(path.join(outputRoot,'RELEASE-INPUTS.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});return result;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  if(process.argv.length!==2)fail('NO_RUNTIME_ARGUMENTS');console.log(JSON.stringify(prepareProductColdStartRelease()));
}
