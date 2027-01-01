import {useEffect,type RefObject} from 'react';
import {isMacPreview,pointerCssX,pointerScale,seekPreviewMedia,sliderTime} from './previewSeek';

/** Mac WKWebView slider drags use the painted track width, including before play. */
export function useMacTimelineScrub(root:RefObject<HTMLElement|null>){
  useEffect(()=>{
    if(!isMacPreview())return;
    const node=root.current;if(!node)return;
    let drag:{id:number;slider:HTMLElement;media:HTMLMediaElement;scale:number}|null=null;
    const sliderFrom=(event:Event)=>event.target instanceof Element?event.target.closest<HTMLElement>('.media-time-slider'):null;
    const seekFromPointer=(event:PointerEvent,slider:HTMLElement,media:HTMLMediaElement,scale:number)=>{
      if(!Number.isFinite(media.duration)||media.duration<=0)return;
      const rect=slider.getBoundingClientRect();
      const x=(scale!==1?event.clientX/scale:pointerCssX(event,slider));
      seekPreviewMedia(media,sliderTime(x,rect.left,rect.width,media.duration));
    };
    const down=(event:PointerEvent)=>{
      const slider=sliderFrom(event);
      const media=node.querySelector<HTMLMediaElement>('video,audio');
      if(event.button!==0||!slider||!media||slider.hasAttribute('data-disabled'))return;
      drag={id:event.pointerId,slider,media,scale:pointerScale(event,slider)};
      slider.setPointerCapture(event.pointerId);
      seekFromPointer(event,slider,media,drag.scale);
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const move=(event:PointerEvent)=>{
      if(!drag||event.pointerId!==drag.id)return;
      seekFromPointer(event,drag.slider,drag.media,drag.scale);
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const finish=(event:PointerEvent)=>{
      if(!drag||event.pointerId!==drag.id)return;
      const ended=drag;drag=null;
      if(ended.slider.hasPointerCapture(event.pointerId))ended.slider.releasePointerCapture(event.pointerId);
      seekFromPointer(event,ended.slider,ended.media,ended.scale);
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    node.addEventListener('pointerdown',down,true);
    node.addEventListener('pointermove',move,true);
    node.addEventListener('pointerup',finish,true);
    node.addEventListener('pointercancel',finish,true);
    node.addEventListener('lostpointercapture',finish,true);
    return()=>{
      node.removeEventListener('pointerdown',down,true);
      node.removeEventListener('pointermove',move,true);
      node.removeEventListener('pointerup',finish,true);
      node.removeEventListener('pointercancel',finish,true);
      node.removeEventListener('lostpointercapture',finish,true);
    };
  },[root]);
}
