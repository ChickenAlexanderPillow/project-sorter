// Independent check of the Tauri minisign envelope against the embedded public key.
const fs = require('node:fs')
const crypto = require('node:crypto')
const [file, manifestPath] = process.argv.slice(2)
const pub = JSON.parse(fs.readFileSync('src-tauri/tauri.conf.json', 'utf8')).plugins.updater.pubkey
const signature = JSON.parse(fs.readFileSync(manifestPath, 'utf8')).platforms['windows-x86_64'].signature
const decode=s=>Buffer.from(s,'base64').toString().trim().split(/\r?\n/)
const raw=Buffer.from(decode(pub)[1],'base64')
const [,line,comment,globalSig]=decode(signature)
const sig=Buffer.from(line,'base64')
const key=crypto.createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),raw.subarray(10)]),type:'spki',format:'der'})
const content=fs.readFileSync(file)
function valid(buf){return crypto.verify(null, sig.toString('ascii',0,2)==='ED'?crypto.createHash('blake2b512').update(buf).digest():buf,key,sig.subarray(10))}
if(!sig.subarray(2,10).equals(raw.subarray(2,10))||!valid(content)||!crypto.verify(null,Buffer.concat([sig.subarray(10),Buffer.from(comment.replace(/^trusted comment: /,''))]),key,Buffer.from(globalSig,'base64')))throw Error('Invalid signature')
content[4096]^=1
if(valid(content))throw Error('Tamper accepted')
console.log('Tauri signature, key ID, trusted comment and tamper rejection passed')
