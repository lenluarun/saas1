import { randomBytes } from 'node:crypto'
import {writeFile} from 'node:fs/promises'
const email=process.argv[2]
if(!email||!/^[^\s@]+@[^\s@]+$/.test(email))throw Error('Supply a local owner email address')
const secret=()=>randomBytes(36).toString('base64url')
await writeFile('.env',['MONGODB_URI=mongodb://127.0.0.1:27017/?replicaSet=rs0','MONGODB_DB=lenlu_bm','PUBLIC_BASE_URL=http://localhost:3000','QR_SECRET='+secret(),'ADMIN_EMAIL='+email,'ADMIN_PASSWORD='+secret()].join('\n'),{flag:'wx',mode:0o600})
console.log('Local configuration saved privately in .env')
