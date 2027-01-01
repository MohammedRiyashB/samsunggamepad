"use strict";
const $ = id => document.getElementById(id);
const dialog = $("settings");
let socket;
let currentStatus = {};
function feedback(text){ $("feedback").textContent = text; }
function renderStatus(s){
  currentStatus=s;
  const connected=s.tvState==="connected";
  $("dot").className="dot "+(connected?"online":(["error"].includes(s.tvState)?"bad":""));
  $("connectionText").textContent=connected?"Samsung TV connected":s.tvState==="connecting"?"Connecting to TV…":s.tvState==="needs_config"?"TV setup required":"TV disconnected";
  $("connectionSub").textContent=s.tvError||`${s.tvHost||"TV"}:${s.tvPort||8002} · ${s.phoneClients||0} controller client(s)`;
}
async function api(url,body){
  const r=await fetch(url,{method:body?"POST":"GET",headers:{"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined});
  const data=await r.json(); if(!r.ok)throw Error(data.error||"Request failed"); return data;
}
function connectSocket(){
  const proto=location.protocol==="https:"?"wss":"ws";
  socket=new WebSocket(`${proto}://${location.host}/ws`);
  socket.onmessage=e=>{try{const m=JSON.parse(e.data);if(m.type==="status")renderStatus(m.status);if(m.type==="input_result"&&!m.ok)feedback(m.error); }catch{}};
  socket.onclose=()=>setTimeout(connectSocket,1800);
}
async function refresh(){try{renderStatus(await api("/api/status"));}catch(e){feedback(e.message);}}
async function send(key){
  try{const result=await api("/api/input",{key});feedback(result.ok?`Sent ${key}`:result.error);}
  catch(e){feedback(e.message);}
}
document.querySelectorAll("[data-key]").forEach(button=>{
  const key=button.dataset.key;
  button.addEventListener("pointerdown",e=>{e.preventDefault();button.setPointerCapture?.(e.pointerId);button.classList.add("pressed");send(key);});
  ["pointerup","pointercancel","lostpointercapture"].forEach(type=>button.addEventListener(type,()=>button.classList.remove("pressed")));
});
function bindStick(id){
  const el=$(id),knob=el.querySelector(".knob");let active=false;
  function move(e){
    if(!active)return;const r=el.getBoundingClientRect(),cx=r.left+r.width/2,cy=r.top+r.height/2;
    let dx=e.clientX-cx,dy=e.clientY-cy;const max=r.width*.29,len=Math.hypot(dx,dy);if(len>max){dx=dx/len*max;dy=dy/len*max;}
    knob.style.transform=`translate(${dx}px,${dy}px)`;
  }
  function reset(){active=false;knob.style.transform="translate(0,0)";}
  el.addEventListener("pointerdown",e=>{active=true;el.setPointerCapture(e.pointerId);move(e);});
  el.addEventListener("pointermove",move);el.addEventListener("pointerup",reset);el.addEventListener("pointercancel",reset);
}
bindStick("leftStick");bindStick("rightStick");
function openSettings(){ $("host").value=currentStatus.tvHost||"10.97.167.198"; $("port").value=currentStatus.tvPort||8002; dialog.showModal(); }
$("settingsOpen").onclick=openSettings;$("settingsOpen2").onclick=openSettings;$("closeSettings").onclick=()=>dialog.close();
$("saveConnect").onclick=async()=>{
  try{const data=await api("/api/connect",{host:$("host").value,port:Number($("port").value),token:$("token").value});$("token").value="";dialog.close();renderStatus(data.status);feedback("Connection requested.");}
  catch(e){feedback(e.message);}
};
$("reconnect").onclick=async()=>{try{await api("/api/connect",{host:currentStatus.tvHost,port:currentStatus.tvPort});feedback("Reconnecting…");}catch(e){openSettings();}};
connectSocket();refresh();setInterval(refresh,5000);
