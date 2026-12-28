const L = (en, hi) => ({ en, hi })
export const VO = {
  'success-missions': {
    title: L('Set up a mission your students will love.', 'ऐसा मिशन बनाइए जो आपके स्टूडेंट्स को पसंद आए।'),
    steps: [
      L('Open Missions, and edit the one you want.', 'Missions खोलिए, और जिसे बदलना है उसे Edit कीजिए।'),
      L('Give it a short title. The picture follows the title.', 'छोटा सा टाइटल दीजिए। तस्वीर टाइटल से अपने आप बनती है।'),
      L('Paste your video in English, and in Hindi.', 'अपना वीडियो अंग्रेज़ी में, और हिंदी में, यहाँ पेस्ट कीजिए।'),
      L('Press Save. Students now watch what to do.', 'Save दबाइए। अब स्टूडेंट्स देखकर समझेंगे।'),
      L('What to submit sets what they send: photos, or a link.', 'What to submit में तय कीजिए वे क्या भेजेंगे: फ़ोटो, या लिंक।'),
    ],
    end: L('Less to read, more to see.', 'पढ़ना कम, देखना ज़्यादा।'),
  },
  'success-students': {
    title: L('Bring your whole batch in, in one go.', 'पूरा बैच एक बार में जोड़िए।'),
    steps: [
      L('Open Students, and press Import list.', 'Students खोलिए, और Import list दबाइए।'),
      L('Choose the CSV file you exported.', 'अपनी CSV फ़ाइल चुनिए।'),
      L('Check the names it found.', 'जो नाम मिले हैं, उन्हें देख लीजिए।'),
      L('Press Import.', 'Import दबाइए।'),
      L('Copy the join link, and send it to your group.', 'जॉइन लिंक कॉपी कीजिए, और अपने ग्रुप में भेजिए।'),
    ],
    end: L('Your batch is in.', 'आपका बैच जुड़ गया।'),
  },
  'success-attendance': {
    title: L('Class over? Attendance takes one file.', 'क्लास ख़त्म? हाज़िरी बस एक फ़ाइल से।'),
    steps: [
      L('On This week, press Upload Zoom file.', 'This week पर Upload Zoom file दबाइए।'),
      L('It matches your students by itself.', 'यह स्टूडेंट्स को अपने आप पहचान लेता है।'),
      L('Press Save attendance.', 'Save attendance दबाइए।'),
      L("A name it doesn't know? Pick the student.", 'कोई नाम नहीं पहचाना? स्टूडेंट चुन दीजिए।'),
    ],
    end: L('Everyone gets their points.', 'सबको उनके पॉइंट्स मिल गए।'),
  },
  'success-check': {
    title: L("Your students' work, waiting for you.", 'आपके स्टूडेंट्स का काम, आपके इंतज़ार में।'),
    steps: [
      L('Open To check. The number is how many wait.', 'To check खोलिए। यह नंबर बताता है कितने बाकी हैं।'),
      L('See what they sent.', 'देखिए उन्होंने क्या भेजा।'),
      L('Good work? Press Pass.', 'काम अच्छा है? Pass दबाइए।'),
    ],
    end: L('Checked, and they see it at once.', 'जाँच हो गई, और उन्हें तुरंत दिख जाता है।'),
  },
  'success-reminders': {
    title: L('Remind your students, from your own WhatsApp number.', 'अपने ही WhatsApp नंबर से स्टूडेंट्स को याद दिलाइए।'),
    steps: [
      L('Press Who has not, to see who is left.', 'Who has not दबाइए, और देखिए कौन बाकी है।'),
      L('Tap Send to all. Nothing goes yet.', 'Send to all पर टैप कीजिए। अभी कुछ नहीं जाता।'),
      L('Read the message. You can edit the words, or switch to Hindi.', 'मैसेज पढ़िए। शब्द बदल सकते हैं, या हिंदी चुन सकते हैं।'),
      L('Press Send. They go one by one.', 'Send दबाइए। मैसेज एक-एक करके जाते हैं।'),
      L('Or let them go by themselves: switch them on in Settings.', 'या इन्हें अपने आप जाने दीजिए: Settings में चालू कीजिए।'),
    ],
    end: L('Nobody falls behind.', 'अब कोई पीछे नहीं छूटेगा।'),
  },
}
export const HI = {
  'Set up a mission': 'मिशन बनाएँ', 'A picture, a video, and what to submit': 'एक तस्वीर, एक वीडियो, और क्या भेजना है', 'Open Missions and press Edit': '“Missions” खोलें और “Edit” दबाएँ', 'A short title: the picture follows it': 'छोटा टाइटल: तस्वीर इसी से बनती है', 'Your video, in English and Hindi': 'आपका वीडियो, अंग्रेज़ी और हिंदी में', 'Press Save': '“Save” दबाएँ', 'What to submit: photos or a link': '“What to submit”: फ़ोटो या लिंक', 'Less to read, more to see': 'पढ़ना कम, देखना ज़्यादा',
  'Add your students': 'अपने स्टूडेंट्स जोड़ें', 'The whole batch from one file': 'एक फ़ाइल से पूरा बैच', 'Students, then Import list': '“Students”, फिर “Import list”', 'Choose your CSV file': 'अपनी CSV फ़ाइल चुनें', 'Check the names it found': 'मिले हुए नाम देखें', 'Press Import': '“Import” दबाएँ', 'Copy the join link for your group': 'ग्रुप के लिए जॉइन लिंक कॉपी करें', 'Your batch is in': 'आपका बैच जुड़ गया',
  'Take attendance from Zoom': 'Zoom से हाज़िरी लें', 'One file after each class': 'हर क्लास के बाद एक फ़ाइल', 'Press Upload Zoom file': '“Upload Zoom file” दबाएँ', 'Students matched by themselves': 'स्टूडेंट्स अपने आप पहचाने गए', 'Press Save attendance': '“Save attendance” दबाएँ', 'A name it does not know? Pick the student': 'नाम नहीं पहचाना? स्टूडेंट चुनें', 'Everyone gets their points': 'सबको पॉइंट्स मिल गए',
  'Check their work': 'उनका काम जाँचें', 'Look, then pass': 'देखें, फिर पास करें', 'To check: how many wait': '“To check”: कितने बाकी हैं', 'See what they sent': 'देखें क्या भेजा', 'Good work? Press Pass': 'काम अच्छा है? “Pass” दबाएँ', 'Checked in seconds': 'सेकंडों में जाँच',
  'Remind your students': 'स्टूडेंट्स को याद दिलाएँ', 'From your own WhatsApp number': 'आपके अपने WhatsApp नंबर से', 'Press Who has not': '“Who has not” दबाएँ', 'Tap Send to all': '“Send to all” पर टैप करें', 'Read it. Edit the words or use Hindi': 'पढ़ें। शब्द बदलें या हिंदी चुनें', 'Press Send: one by one': '“Send” दबाएँ: एक-एक करके', 'Or switch them on in Settings': 'या “Settings” में चालू करें', 'Nobody falls behind': 'कोई पीछे नहीं छूटेगा',
}
