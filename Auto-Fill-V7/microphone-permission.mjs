const status=document.getElementById('permission-status'),button=document.getElementById('retry');
let pending=false;
async function requestPermission(){
  if(pending)return;pending=true;button.disabled=true;status.textContent='Requesting microphone access…';
  try {
    const stream=await navigator.mediaDevices.getUserMedia({audio:true});
    stream.getTracks().forEach(track=>track.stop());
    status.textContent='Microphone allowed. Return to the AutoFill chat and click the microphone to speak.';
    await chrome.runtime.sendMessage({action:'VOICE_PERMISSION_RESULT',ok:true}).catch(()=>{});
    const current=await chrome.tabs.getCurrent();
    const returnId=Number(new URL(location.href).searchParams.get('returnTab'));
    if(current?.id!=null){
      if(current.active && Number.isInteger(returnId) && returnId>0) await chrome.tabs.update(returnId,{active:true}).catch(()=>{});
      await chrome.tabs.remove(current.id).catch(()=>{});
    }
  } catch(error) {
    status.textContent=`Microphone access was not allowed (${error.message}). Check Edge site settings and try again.`;
    chrome.runtime.sendMessage({action:'VOICE_PERMISSION_RESULT',ok:false}).catch(()=>{});
  } finally {pending=false;button.disabled=false;}
}
button.addEventListener('click',requestPermission);
requestPermission();
