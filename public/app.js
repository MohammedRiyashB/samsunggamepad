"use strict";
const $=id=>document.getElementById(id);
const dialog=$("settings");
let socket,currentStatus={};
const api=async(url,body)=>{
 const r=await fetch(url,{method:body?"POST":"GET",headers:{"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined});
 const d=await r.json();if(!r.ok)throw Error(d.error||"Request failed");return d;
};
function feedback(t){$("feedback").textContent=t;}
function renderStatus(s){
 currentStatus=s;const ok=s.tvState==="connected";
 $("dot").className="dot "+(ok?"online":s.tvState==="error"?"bad":"");
 $("connectionText").textContent=ok?"SAMSUNG TV CONNECTED":s.tvState==="connecting"?"CONNECTING…":s.tvState==="needs_config"?"TV SETUP REQUIRED":"TV DISCONNECTED";
 $("connectionSub").textContent=s.tvError||`${s.tvHost||"TV"}:${s.tvPort||8002} · ${s.phoneClients||0} phone(s)`;
 if(s.stats){$("sentCount").textContent=s.stats.sent||0;$("lastInput").textContent=s.stats.lastInput||"—";}
}
async function refresh(){try{renderStatus(await api("/api/status"));}catch(e){feedback(e.message);}}
async function sendButton(key,pressed=true){
 try{const r=await api("/api/input",{key,pressed});if(!r.ok)feedback(r.error);else if(pressed)feedback("Sent "+key);}
 catch(e){feedback(e.message);}
}
async function sendAxis(stick,x,y){
 try{await api("/api/axis",{stick,x,y});}catch(e){feedback(e.message);}
}
function bindButton(el){
 const key=el.dataset.key;let down=false;
 const press=e=>{e.preventDefault();if(down)return;down=true;el.classList.add("pressed");el.setPointerCapture?.(e.pointerId);sendButton(key,true);};
 const release=e=>{if(!down)return;down=false;el.classList.remove("pressed");sendButton(key,false);};
 el.addEventListener("pointerdown",press);
 ["pointerup","pointercancel","lostpointercapture"].forEach(t=>el.addEventListener(t,release));
 el.addEventListener("contextmenu",e=>e.preventDefault());
}
document.querySelectorAll("[data-key]").forEach(bindButton);
function bindStick(id,name){
 const el=$(id),knob=el.querySelector(".knob");let active=false,last=0;
 function move(e){
  if(!active)return;const r=el.getBoundingClientRect(),cx=r.left+r.width/2,cy=r.top+r.height/2;
  let dx=e.clientX-cx,dy=e.clientY-cy,max=Math.min(r.width,r.height)*.34;
  const len=Math.hypot(dx,dy);if(len>max){dx=dx/len*max;dy=dy/len*max;}
  knob.style.transform=`translate(${dx}px,${dy}px)`;
  const x=Math.max(-1,Math.min(1,dx/max)),y=Math.max(-1,Math.min(1,dy/max));
  const now=performance.now();if(now-last>28){last=now;sendAxis(name,x,y);}
 }
 function reset(){if(!active)return;active=false;knob.style.transform="translate(0,0)";sendAxis(name,0,0);}
 el.addEventListener("pointerdown",e=>{e.preventDefault();active=true;el.setPointerCapture(e.pointerId);move(e);});
 el.addEventListener("pointermove",move);el.addEventListener("pointerup",reset);el.addEventListener("pointercancel",reset);el.addEventListener("lostpointercapture",reset);
}
bindStick("leftStick","left");bindStick("rightStick","right");
function openSettings(){$("host").value=currentStatus.tvHost||"10.97.167.198";$("port").value=currentStatus.tvPort||8002;dialog.showModal();}
$("settingsOpen").onclick=openSettings;$("settingsOpen2").onclick=openSettings;$("closeSettings").onclick=()=>dialog.close();
$("saveConnect").onclick=async()=>{try{const d=await api("/api/connect",{host:$("host").value,port:Number($("port").value),token:$("token").value});$("token").value="";dialog.close();renderStatus(d.status);feedback("Connecting to both TV input channels…");}catch(e){feedback(e.message);}};
$("reconnect").onclick=async()=>{try{await api("/api/connect",{host:currentStatus.tvHost,port:currentStatus.tvPort});feedback("Reconnecting…");}catch(e){openSettings();}};
function connectSocket(){
 const p=location.protocol==="https:"?"wss":"ws";socket=new WebSocket(`${p}://${location.host}/ws`);
 socket.onmessage=e=>{try{const m=JSON.parse(e.data);if(m.type==="status")renderStatus(m.status);if(m.type==="telemetry"&&m.stats){$("sentCount").textContent=m.stats.sent;$("lastInput").textContent=m.stats.lastInput||"—";}}catch{}};
 socket.onclose=()=>setTimeout(connectSocket,1500);
}
connectSocket();refresh();setInterval(refresh,4000);
