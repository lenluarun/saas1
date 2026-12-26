// Sign disposable test receipts with the same Node format as OGD checkLicense.
import {generateKeyPairSync, sign, createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const {publicKey,privateKey}=generateKeyPairSync('ed25519');
const now=Date.now(), hour=3600000;
function issue(changes) {
  const data={v:1,app:'bm',platform:'linux',serial:'test',status:'active',
    installation:'a'.repeat(64),nonce:'b'.repeat(64),
    credential:createHash('sha256').update('c'.repeat(64)).digest('hex'),
    checkedAt:now,expiresAt:now+hour,graceUntil:now+31*hour,...changes};
  const payload=Buffer.from(JSON.stringify(data)).toString('base64url');
  return {payload,signature:sign(null,Buffer.from(payload),privateKey).toString('base64url')};
}
const active=issue({}), revoked=issue({status:'revoked'});
const input=JSON.stringify({
  now,key:publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('base64'),
  active,revoked,expired:issue({status:'expired'}),replaced:issue({status:'replaced'}),
  wrongProduct:issue({app:'sw'}),longGrace:issue({graceUntil:now+32*hour}),
  tampered:{...active,signature:revoked.signature},
  grace:issue({status:'grace',expiresAt:now-hour,graceUntil:now+29*hour})
});
execFileSync(process.argv[2],[],{input,stdio:['pipe','inherit','inherit']});
