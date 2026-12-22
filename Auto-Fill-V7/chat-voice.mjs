export function bindVoiceInput({button, status, input, send, report}) {
  let recognition=null, stream=null, audio=null, frame=0, wantsSend=false, hasSpeech=false, base='', permissionTabId=null, disposed=false;
  const bars=[...status.querySelectorAll('i')];
  async function openPermissionPage() {
    if (permissionTabId !== null) {
      try { await chrome.tabs.update(permissionTabId,{active:true}); return; } catch { permissionTabId=null; }
    }
    const [current] = await chrome.tabs.query({active:true,currentWindow:true});
    const url = new URL(chrome.runtime.getURL('microphone-permission.html'));
    if (current?.id != null) url.searchParams.set('returnTab', String(current.id));
    const tab = await chrome.tabs.create({url:url.href,active:true});
    permissionTabId=tab.id;
    report('Allow microphone access in the opened tab, then click the microphone again.');
  }
  function onPermissionMessage(message,sender) {
    if (sender.id !== chrome.runtime.id || message?.action !== 'VOICE_PERMISSION_RESULT') return;
    if (permissionTabId !== null && sender.tab?.id !== permissionTabId) return;
    if (message.ok) { permissionTabId=null; report('Microphone access allowed. Click the microphone to start speaking.'); }
    else report('Microphone access was not allowed. Follow the instructions in the permission tab.');
  }
  chrome.runtime.onMessage.addListener(onPermissionMessage);
  function cleanup() {
    cancelAnimationFrame(frame); frame=0;
    stream?.getTracks().forEach(track=>track.stop());stream=null;
    if (audio) audio.close().catch(()=>{});audio=null;
    button.classList.remove('is-recording');button.setAttribute('aria-label','Start voice input');button.title='Start voice input';status.hidden=true;
  }
  button.addEventListener('click',async()=>{
    if(recognition){wantsSend=true;recognition.stop();return;}
    const Recognizer=window.SpeechRecognition || window.webkitSpeechRecognition;
    if(!Recognizer || !navigator.mediaDevices?.getUserMedia){report('Voice input is not available in this browser.');return;}
    button.disabled=true;
    try {
      let permission;
      try { permission = await navigator.permissions?.query({name:'microphone'}); } catch {}
      if (permission && permission.state !== 'granted') { await openPermissionPage(); return; }
      stream=await navigator.mediaDevices.getUserMedia({audio:true});
      if (disposed) {stream.getTracks().forEach(track=>track.stop());stream=null;return;}
      audio=new AudioContext();const source=audio.createMediaStreamSource(stream), analyser=audio.createAnalyser();analyser.fftSize=256;source.connect(analyser);
      const samples=new Uint8Array(analyser.frequencyBinCount);
      const draw=()=>{analyser.getByteFrequencyData(samples);bars.forEach((bar,i)=>{const value=samples[Math.floor((i+1)*samples.length/12)]||0;bar.style.height=`${4+Math.round(value/255*18)}px`;});frame=requestAnimationFrame(draw);};draw();
      base=input.value.trim();hasSpeech=false;wantsSend=false;
      recognition=new Recognizer();recognition.continuous=true;recognition.interimResults=true;recognition.lang=navigator.language || 'en-US';
      recognition.onresult=event=>{let words='';for(let i=0;i<event.results.length;i++) words+=event.results[i][0].transcript;hasSpeech=!!words.trim();input.value=[base,words.trim()].filter(Boolean).join(' ');input.dispatchEvent(new Event('input',{bubbles:true}));};
      recognition.onerror=event=>{wantsSend=false;report(`Voice input stopped: ${event.error}. Check microphone permission and speech recognition availability.`);};
      recognition.onend=()=>{const submit=wantsSend&&hasSpeech;recognition=null;cleanup();if(submit)send();};
      recognition.start();button.classList.add('is-recording');button.setAttribute('aria-label','Finish voice input and send');button.title='Finish voice input and send';status.hidden=false;
    } catch(error) {
      recognition=null;cleanup();
      if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') {
        try { await openPermissionPage(); } catch { report('Could not open microphone permission. Check the extension microphone permission in Edge settings.'); }
      } else report(`Could not start voice input: ${error.message}. Check that a microphone is connected.`);
    }
    finally {button.disabled=false;}
  });
  return ()=>{disposed=true;chrome.runtime.onMessage.removeListener(onPermissionMessage);wantsSend=false;if(recognition){recognition.onend=null;recognition.abort();recognition=null;}cleanup();};
}
