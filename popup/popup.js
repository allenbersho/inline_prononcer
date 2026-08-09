document.addEventListener('DOMContentLoaded', () => {
  const speedButtons = document.querySelectorAll('#speed-selector button');
  const voiceSelect = document.getElementById('voice-select');
  const testInput = document.getElementById('test-input');
  const testBtn = document.getElementById('test-btn');
  const testResults = document.getElementById('test-results');
  const resWord = document.getElementById('res-word');
  const resPhonetic = document.getElementById('res-phonetic');
  const resDef = document.getElementById('res-def');
  const resPlay = document.getElementById('res-play');

  let currentSpeechRate = 1.0;
  let currentAudioUrl = null;
  let currentSearchTerm = "";

  // Load saved preferences
  chrome.storage.local.get(['speechRate', 'preferredVoice'], (res) => {
    if (res.speechRate) {
      currentSpeechRate = parseFloat(res.speechRate);
      speedButtons.forEach(btn => {
        btn.classList.toggle('active', parseFloat(btn.dataset.rate) === currentSpeechRate);
      });
    }
  });

  // Populate Web Speech API Voices
  function populateVoices() {
    if (!('speechSynthesis' in window)) return;
    const voices = speechSynthesis.getVoices();
    voiceSelect.innerHTML = '<option value="">Default System Voice</option>';

    voices.filter(v => v.lang.startsWith('en')).forEach(voice => {
      const option = document.createElement('option');
      option.value = voice.name;
      option.textContent = `${voice.name} (${voice.lang})`;
      voiceSelect.appendChild(option);
    });

    chrome.storage.local.get(['preferredVoice'], (res) => {
      if (res.preferredVoice) voiceSelect.value = res.preferredVoice;
    });
  }

  populateVoices();
  if ('speechSynthesis' in window) {
    speechSynthesis.onvoiceschanged = populateVoices;
  }

  // Speed selection
  speedButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      speedButtons.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentSpeechRate = parseFloat(btn.dataset.rate);
      chrome.storage.local.set({ speechRate: currentSpeechRate });
    });
  });

  // Voice selection
  voiceSelect.addEventListener('change', () => {
    chrome.storage.local.set({ preferredVoice: voiceSelect.value });
  });

  // Quick Test Lookup
  testBtn.addEventListener('click', performTestLookup);
  testInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') performTestLookup();
  });

  async function performTestLookup() {
    const word = testInput.value.trim();
    if (!word) return;
    currentSearchTerm = word;

    testResults.classList.remove('hidden');
    resWord.textContent = word;
    resPhonetic.textContent = "Loading...";
    resDef.textContent = "Searching dictionary...";
    currentAudioUrl = null;

    try {
      const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word.toLowerCase())}`);
      if (!res.ok) throw new Error("Not found");
      const data = await res.json();
      const entry = data[0];

      resWord.textContent = entry.word || word;
      resPhonetic.textContent = entry.phonetic || (entry.phonetics && entry.phonetics[0] ? entry.phonetics[0].text : '');
      
      let defText = "No definition text found.";
      if (entry.meanings && entry.meanings.length > 0 && entry.meanings[0].definitions.length > 0) {
        defText = `[${entry.meanings[0].partOfSpeech}] ${entry.meanings[0].definitions[0].definition}`;
      }
      resDef.textContent = defText;

      // Extract audio URL
      if (entry.phonetics) {
        for (const p of entry.phonetics) {
          if (p.audio) {
            currentAudioUrl = p.audio.startsWith('//') ? 'https:' + p.audio : p.audio;
            break;
          }
        }
      }
    } catch (e) {
      resPhonetic.textContent = "";
      resDef.textContent = "Definition not found in dictionary. Sound playback is still available via Text-to-Speech.";
    }
  }

  // Play button in popup
  resPlay.addEventListener('click', () => {
    if (!currentSearchTerm) return;

    if (currentAudioUrl) {
      const audio = new Audio(currentAudioUrl);
      audio.playbackRate = currentSpeechRate;
      audio.play().catch(() => playTTS(currentSearchTerm));
    } else {
      playTTS(currentSearchTerm);
    }
  });

  function playTTS(text) {
    if (!('speechSynthesis' in window)) return;
    speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = currentSpeechRate;
    const selectedVoiceName = voiceSelect.value;
    if (selectedVoiceName) {
      const voices = speechSynthesis.getVoices();
      const match = voices.find(v => v.name === selectedVoiceName);
      if (match) utterance.voice = match;
    }
    speechSynthesis.speak(utterance);
  }
});
