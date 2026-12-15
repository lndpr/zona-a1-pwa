/* ZONA A1 — service worker untuk Web Push (alert zona BR1/BR2 + USD Holiday H-1).
   Push dari Worker tanpa payload: isi alert diambil dari /api/push/last. */
const API = "https://zona-a1-signal-api.landungprakoso14.workers.dev";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  event.waitUntil((async () => {
    let title="ALERT ZONA";
    let body="Harga masuk area blok BR1/BR2. Buka ZONA A1 untuk detail.";
    let tag="a1-zone";
    try {
      const r=await fetch(API+"/api/push/last",{cache:"no-store"});
      if(r.ok) {
        const j=await r.json();
        if(j&&j.title){title=j.title;body=j.body||body;tag=j.tag||tag;}
      }
    } catch (_) {}
    const isUsdHoliday=String(tag).startsWith("a1-usd-holiday-");
    const target=isUsdHoliday
      ? new URL("ebook.html",self.registration.scope).href
      : new URL("./#a1LiveZones",self.registration.scope).href;
    await self.registration.showNotification(title,{
      body,tag,renotify:true,icon:"icon-192.png",badge:"icon-192.png",
      vibrate:[200,100,200,100,300],data:{url:target}
    });
  })());
});
self.addEventListener("notificationclick",(event)=>{
  event.notification.close();
  const raw=(event.notification.data&&event.notification.data.url)||self.registration.scope;
  const target=new URL(raw,self.registration.scope).href;
  event.waitUntil((async()=>{
    const clients=await self.clients.matchAll({type:"window",includeUncontrolled:true});
    for(const client of clients){
      if(client.url.startsWith(self.registration.scope)&&"navigate" in client){
        try{await client.navigate(target);}catch(_){}
        if("focus" in client) await client.focus();
        return;
      }
    }
    if(self.clients.openWindow) await self.clients.openWindow(target);
  })());
});
