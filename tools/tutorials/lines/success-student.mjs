const L = (en, hi) => ({ en, hi })
export const VO = {
  'st-tour': {
    title: L('Welcome! This is your success app. Let me show you around.', 'स्वागत है! यह आपका सक्सेस ऐप है। चलिए, आपको दिखाती हूँ।'),
    steps: [
      L('This ring is your journey. Complete all twelve missions, and you graduate.', 'यह रिंग आपका सफ़र है। बारह मिशन पूरे कीजिए, और आप ग्रेजुएट।'),
      L('The yellow card always shows your one next step.', 'पीला कार्ड हमेशा आपका अगला एक कदम दिखाता है।'),
      L('Tap Missions to see all of them.', 'सारे मिशन देखने के लिए Missions पर टैप कीजिए।'),
      L('A green tick means that mission is complete.', 'हरा टिक मतलब वह मिशन पूरा हो गया।'),
      L('And Leaders shows where you stand in your batch.', 'और Leaders में दिखता है कि आप अपने बैच में कहाँ हैं।'),
    ],
    end: L("That's it. Open your first mission today!", 'बस इतना ही। आज ही अपना पहला मिशन खोलिए!'),
  },
  'st-live': {
    title: L("Your live class is today. Here's how to join.", 'आज आपकी लाइव क्लास है। जॉइन करना देखिए।'),
    steps: [
      L('On class day, your next step says when it starts.', 'क्लास के दिन, आपका अगला कदम बताता है कि क्लास कब शुरू होगी।'),
      L('In Zoom, keep this same name. That is how you are counted.', 'ज़ूम में यही नाम रखिए। इसी से आपकी हाज़िरी लगती है।'),
      L('Tap Join the live class. Zoom opens.', 'Join the live class पर टैप कीजिए। ज़ूम खुल जाएगा।'),
      L('Stay till the end, and you earn the full points.', 'आख़िर तक रुकिए, और पूरे पॉइंट्स पाइए।'),
    ],
    end: L('See you in class!', 'क्लास में मिलते हैं!'),
  },
  'st-mission': {
    title: L("Let's complete a mission together.", 'चलिए, साथ में एक मिशन पूरा करते हैं।'),
    steps: [
      L('Open the mission. You can watch what to do right here.', 'मिशन खोलिए। क्या करना है, यहीं देख सकते हैं।'),
      L('These pictures show what to submit: photos, or a link.', 'ये तस्वीरें बताती हैं क्या भेजना है: फ़ोटो, या लिंक।'),
      L('Tap Submit my work.', 'Submit my work पर टैप कीजिए।'),
      L('Add your photos from the camera or gallery.', 'कैमरे या गैलरी से अपनी फ़ोटो जोड़िए।'),
      L('Then tap Send.', 'फिर Send पर टैप कीजिए।'),
    ],
    end: L('Sent! One mission closer to graduating.', 'भेज दिया! ग्रेजुएशन के एक मिशन और क़रीब।'),
  },
  'st-certificate': {
    title: L('All twelve missions done? Here is your certificate.', 'बारहों मिशन पूरे? यह रहा आपका सर्टिफ़िकेट।'),
    steps: [
      L('Your home turns gold. You graduated!', 'आपका होम सुनहरा हो जाता है। आप ग्रेजुएट हो गए!'),
      L('Tap View certificate.', 'View certificate पर टैप कीजिए।'),
      L('Check the spelling of your name. If it is right, tap Yes.', 'अपने नाम की स्पेलिंग देखिए। सही है तो Yes पर टैप कीजिए।'),
      L('This is yours, with your own name on it.', 'यह आपका है, आपके अपने नाम के साथ।'),
      L('Save it to your phone, or share it with your clients.', 'इसे फ़ोन में सेव कीजिए, या अपने क्लाइंट्स के साथ शेयर कीजिए।'),
    ],
    end: L('Congratulations, graduate!', 'बहुत-बहुत बधाई!'),
  },
}
export const HI = {
  'Your app in a minute': 'आपका ऐप, एक मिनट में', 'Twelve missions to graduate': 'ग्रेजुएट होने के लिए बारह मिशन',
  'Complete 12 missions and graduate': '12 मिशन पूरे करें और ग्रेजुएट बनें', 'Your one next step': 'आपका अगला एक कदम', 'Tap Missions': '“Missions” पर टैप करें',
  'Green tick: complete': 'हरा टिक: पूरा', 'Leaders: where you stand': '“Leaders”: आप कहाँ हैं', 'Open your first mission today': 'आज ही पहला मिशन खोलें',
  'Join the live class': 'लाइव क्लास जॉइन करें', 'One tap on class day': 'क्लास के दिन, एक टैप में', 'Class day: see when it starts': 'क्लास का दिन: कब शुरू होगी देखें',
  'Keep this name in Zoom': 'ज़ूम में यही नाम रखें', 'Tap Join the live class': '“Join the live class” पर टैप करें', 'Stay till the end for full points': 'पूरे पॉइंट्स के लिए आख़िर तक रुकें', 'See you in class': 'क्लास में मिलते हैं',
  'Complete a mission': 'मिशन पूरा करें', 'Watch, shoot, submit': 'देखें, शूट करें, भेजें', 'Watch what to do': 'क्या करना है, देखें', 'What to submit': 'क्या भेजना है',
  'Tap Submit my work': '“Submit my work” पर टैप करें', 'Add your photos': 'अपनी फ़ोटो जोड़ें', 'Tap Send': '“Send” पर टैप करें', 'One mission closer': 'एक मिशन और क़रीब',
  'Get your certificate': 'अपना सर्टिफ़िकेट पाएँ', 'When all 12 missions are complete': 'जब 12 मिशन पूरे हो जाएँ', 'You graduated!': 'आप ग्रेजुएट हो गए!', 'Tap View certificate': '“View certificate” पर टैप करें',
  'Check your name, then tap Yes': 'अपना नाम देखें, फिर “Yes” पर टैप करें',
  'Yours, with your name': 'आपका, आपके नाम के साथ', 'Save it or share it': 'सेव करें या शेयर करें', 'Congratulations!': 'बधाई हो!',
}
