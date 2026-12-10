#!/usr/bin/env node
// Run from the built Fedora candidate using its server.env.
import process from 'node:process';
import console from 'node:console';
import {gateEventSchema} from '../packages/contracts/dist/index.js';
import {createRequire} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import {resolve} from 'node:path';
import {createInterface} from 'node:readline/promises';
const require=createRequire(resolve('apps/server/package.json'));
const mqtt=require('mqtt');
const env=process.env;
if (!process.stdin.isTTY) throw Error('Run this script by filename in a terminal; its prompts need stdin');
if(!env.ORFIO_MQTT_URL || !env.ORFIO_DASHBOARD_DB_PATH) throw Error('Load the running demo server.env first');
const db=new DatabaseSync(env.ORFIO_DASHBOARD_DB_PATH);
db.exec('PRAGMA busy_timeout=3000');
const rl=createInterface({input:process.stdin,output:process.stdout});
const client=mqtt.connect(env.ORFIO_MQTT_URL,{username:env.ORFIO_MQTT_USERNAME,password:env.ORFIO_MQTT_PASSWORD,reconnectPeriod:1000});
let ready=false, busy=false;
client.on('connect',()=>client.subscribe('orfio/v1/gate/events',{qos:1},(err,grants)=>{
 if(err||!grants?.length||grants[0].qos===128){console.error('MQTT subscription failed');return}
 ready=true;console.log('Ready. Tap a card on the Gate RFID reader.');
}));
client.on('error',e=>console.error('MQTT:',e.message));
client.on('message',async(topic,buf,packet)=>{
 if(!ready||busy||packet.retain||packet.qos!==1||topic!=='orfio/v1/gate/events')return;
 let parsed;try{parsed=gateEventSchema.safeParse(JSON.parse(buf.toString()))}catch{return}
 if(!parsed.success||parsed.data.type!=='rfid.scanned'||parsed.data.deviceId!==env.ORFIO_GATE_SESSION_ID)return;
 const e=parsed.data;
 const uid=e.payload.uid;busy=true;
 try{
 const existing=db.prepare('SELECT display_name FROM students WHERE rfid_uid=?').get(uid);
 if(existing){console.log('Card already registered.');return}
 console.log('Card detected.');
 const name=(await rl.question('Student name (Enter to skip): ')).trim();if(!name)return;
 const university=(await rl.question('University ID: ')).trim();if(!university)return;
 const row=db.prepare('SELECT id,rfid_uid FROM students WHERE university_id=?').get(university);
 const now=new Date().toISOString();
 if(row){
 if(row.rfid_uid && row.rfid_uid!==uid && (await rl.question('Replace existing card? [y/N] ')).trim().toLowerCase()!=='y')return;
 db.prepare('UPDATE students SET display_name=?,rfid_uid=?,updated_at=? WHERE id=?').run(name,uid,now,row.id);
 }else db.prepare('INSERT INTO students(id,university_id,display_name,rfid_uid,active,created_at,updated_at) VALUES(?,?,?,?,1,?,?)').run('demo-enrolled-'+university,university,name,uid,now,now);
 console.log('Enrollment saved. Tap the next card.');
 }catch{console.error('Enrollment failed: check that the university ID and card are unique.')}finally{busy=false}
});
process.on('SIGINT',()=>{client.end(true);rl.close();db.close();process.exit(0)});
