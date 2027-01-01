const pendingSeeks=new WeakMap<HTMLMediaElement,number>();

export function isMacPreview(){
  return navigator.userAgent.includes('Mac');
}

/** Map a pointer position onto the painted slider. One CSS pixel is one slider pixel. */
export function sliderPercent(clientX:number,left:number,width:number){
  if(!(width>0)||!Number.isFinite(clientX)||!Number.isFinite(left))return 0;
  return Math.max(0,Math.min(1,(clientX-left)/width));
}

export function sliderTime(clientX:number,left:number,width:number,duration:number){
  if(!(duration>0))return 0;
  return sliderPercent(clientX,left,width)*duration;
}

/** Prefer the painted slider box when WebKit pointer coordinates leave CSS pixels. */
export function pointerCssX(event:PointerEvent,slider:HTMLElement){
  const rect=slider.getBoundingClientRect();
  let x=event.clientX;
  const target=event.target instanceof Element?event.target:null;
  if(target&&slider.contains(target)&&Number.isFinite(event.offsetX)){
    const fromOffset=target.getBoundingClientRect().left+event.offsetX;
    if(Math.abs(fromOffset-x)>1.5&&fromOffset>=rect.left-2&&fromOffset<=rect.right+2)x=fromOffset;
  }
  const dpr=window.devicePixelRatio||1;
  if(dpr>1&&(x<rect.left-2||x>rect.right+2)){
    const scaled=event.clientX/dpr;
    if(scaled>=rect.left-2&&scaled<=rect.right+2)x=scaled;
  }
  return x;
}

export function pointerScale(event:PointerEvent,slider:HTMLElement){
  const cssX=pointerCssX(event,slider);
  if(!Number.isFinite(cssX)||cssX===0||Math.abs(event.clientX-cssX)<1.5)return 1;
  const scale=event.clientX/cssX;
  return Number.isFinite(scale)&&scale>0?scale:1;
}

export function markPreviewPositioned(media:HTMLMediaElement){
  media.closest('.pepper-video-skin')?.classList.add('pepper-preview-positioned');
}

export function retryPreviewSeek(media:HTMLMediaElement){
  const next=pendingSeeks.get(media);
  if(next===undefined)return;
  if(!media.seeking&&Math.abs(media.currentTime-next)<=.05){
    pendingSeeks.delete(media);
    return;
  }
  try{media.currentTime=next;}catch{/* A detached player cannot seek. */}
}

/** Seek even before play. WKWebView can ignore currentTime until media data is ready. */
export function seekPreviewMedia(media:HTMLMediaElement,time:number){
  const duration=Number.isFinite(media.duration)&&media.duration>0?media.duration:time;
  const next=Math.max(0,Math.min(duration,time));
  pendingSeeks.set(media,next);
  markPreviewPositioned(media);
  if(isMacPreview()&&media instanceof HTMLVideoElement&&media.preload!=='auto')media.preload='auto';
  try{media.currentTime=next;}catch{/* A detached player cannot seek. */}
  queueMicrotask(()=>retryPreviewSeek(media));
}

export function bindPreviewSeekRetry(media:HTMLMediaElement){
  const retry=()=>retryPreviewSeek(media);
  const reveal=()=>markPreviewPositioned(media);
  const events=['loadeddata','canplay','progress','seeked','play','playing'] as const;
  events.forEach(event=>media.addEventListener(event,retry));
  media.addEventListener('seeking',reveal);
  return()=>{
    events.forEach(event=>media.removeEventListener(event,retry));
    media.removeEventListener('seeking',reveal);
  };
}
