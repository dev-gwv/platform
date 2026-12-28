import { clock, dayGap, dueWords, inWords, longDay, monthName, ordinal, shortDay, weekDay, whenWords } from './when'

/**
 * Every sentence the student app says, in one place, so that Hindi can come
 * later by adding a second set beside this one. The rules they follow:
 * "live class" (never "lives"), "Still to send", "Send again" (never "Redo"),
 * "your coach" (never "mentor"), "taken back"; a state line stays under about
 * nine words; nothing frightens (no "Missed", no "0%", no "late" in red).
 * Pure: every date takes `now`.
 */

const num = (v: number) => v.toLocaleString('en-IN')
const many = (count: number, one: string, more = `${one}s`) => `${num(count)} ${count === 1 ? one : more}`

/** "Mission 9 · Albums that sell"; a mission still called "Mission 9" is said once. */
export const missionName = (number: number, title: string): string =>
  !title.trim() || title.trim().toLowerCase() === `mission ${number}` ? `Mission ${number}` : `Mission ${number} · ${title.trim()}`

/** "Mission 9". */
export const missionShort = (number: number): string => `Mission ${number}`

/** What the work of a mission is called: the mission itself ("Mission 9"; owner, 28 Dec: students complete missions, never "assignments"), or a monthly one's own title. */
export const workName = (a: { mission_number: number | null; title: string }): string =>
  a.mission_number ? `Mission ${a.mission_number}` : a.title

/** The first line of a note, cut where a phone would wrap it for the third time. */
export function firstLine(note: string | null | undefined, max = 110): string | null {
  const line = (note ?? '').split(/\r?\n/).map((l) => l.trim()).find(Boolean)
  if (!line) return null
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line
}

/** "2.1 of 3.8 MB", both in the unit of the whole. */
export function progressWords(loaded: number, total: number): string {
  const mb = 1024 * 1024
  if (total >= mb) return `${(Math.min(loaded, total) / mb).toFixed(1)} of ${(total / mb).toFixed(1)} MB`
  return `${Math.round(Math.min(loaded, total) / 1024)} of ${Math.max(1, Math.round(total / 1024))} KB`
}

export const W = {
  common: {
    tryAgain: 'Try again',
    done: 'Done',
    later: 'Later',
    cancel: 'Cancel',
    didNotLoad: 'This did not load.',
    wrong: 'Something went wrong. Please try again.',
    offline: 'Could not reach the server. Check your internet and try again.',
    fileNotOpened: 'This file could not be opened.',
    coach: 'Message your coach',
    otherNumber: 'Use another number',
    loading: 'Loading',
  },

  tabs: { home: 'Home', missions: 'Missions', leaders: 'Leaders', me: 'Me', label: 'Student app' },

  signIn: {
    phoneTitle: 'Your mobile number',
    nameTitle: 'What is your name?',
    batchTitle: 'Which batch?',
    phoneHint: 'A mobile number has 10 digits and starts with 6, 7, 8 or 9.',
    nameLabel: 'Your name',
    namePlaceholder: 'First and last name',
    nameNote: 'This name goes on your certificate.',
    nameBad: 'Type your first and last name, in letters only.',
    go: 'Continue',
    join: 'Join',
    joining: (batch: string) => `You are joining ${batch}.`,
    /** Under "What is your name?" for a student already on the list, whose name it did not have. */
    knownWhy: 'So your coach knows who you are.',
    /** The whole screen of a join link that is no batch's any more (archived, replaced by a new link, cut short). */
    oldLink: 'This link no longer works.',
    oldLinkAsk: 'Ask your coach for the new one.',
    /** Its one button, for someone who is a student already: on to the plain address, where their number signs them in. */
    alreadyStudent: 'Already a student? Sign in',
    unknown: 'We could not find this number. Open the join link your coach sent you.',
    /** The same for someone who came from a link that no longer works: that link is the one they opened. */
    unknownOldLink: 'We could not find this number. Ask your coach for the new link.',
    notInBatch: (batch: string) => `We could not find this number in ${batch}. Use the number you gave your coach.`,
  },

  home: {
    /** Without a name (a student still called "Student 2210"), the greeting stands alone. */
    hi: (first: string | null) => (first ? `Hi ${first}` : 'Hello'),
    ring: (done: number, needed: number) => `${done} of ${needed}`,
    ringLabel: (done: number, needed: number) => `${done} of ${needed} missions complete`,
    toGo: (left: number) => (left === 1 ? '1 mission to go. Almost there.' : `${left} missions to graduate`),
    /** Where an assignment counts once it has passed: what is still theirs to send, and what is sent and with the coach. */
    toSendChecked: (toSend: number, checked: number) => `${toSend} to send · ${checked} being checked`,
    allSent: 'All sent',
    /** The same headline where an assignment they may miss is still open and unsent. */
    enoughSent: 'Enough sent',
    graduated: 'You graduated',
    points: 'Points',
    lives: 'Live classes',
    livesValue: (came: number, of: number) => `${came} of ${of}`,
    firstLive: (iso: string, now: number) => `Your first live class: ${whenWords(iso, now)}`,
    nextLive: (iso: string, now: number) => `Next live class: ${whenWords(iso, now)}`,
    counting: (number: number) => `Attendance for Mission ${number} is being counted.`,
    nextStep: 'Next step',
    stillToSend: 'Still to send',
    andMore: (count: number) => `and ${count} more`,
    missions: 'Your missions',
    videos: 'Watch how',
    rowAgain: 'Your coach asked for it again',
    rowWasDue: (iso: string) => `Was due ${weekDay(iso)}`,
    rowBefore: 'From before you joined',
    rowNoDue: 'Send it when you are ready',
    viewCertificate: 'View certificate',
    me: 'Me',
    tile: {
      done: (number: number) => `Mission ${number}: done`,
      send: (number: number) => `Mission ${number}: something to send`,
      later: (number: number) => `Mission ${number}: not yet`,
    },
  },

  /** Everything is sent and the certificate waits: the same words on Home, the Certificate page and Me. */
  waiting: {
    course: 'All sent so far. Your certificate comes after the last live class.',
    /** The last live class is over, and who came to it is still being counted. */
    counting: "All sent. Your certificate comes once the last class's attendance is counted.",
    checking: 'Checking your last mission. Your certificate comes right after.',
    /** Where an assignment counts once it has passed: all are sent, and this many still wait for their check. */
    sentAll: (left: number) => `All sent. ${many(left, 'mission')} ${left === 1 ? 'is' : 'are'} being checked.`,
    /** The same while an assignment they may miss is still open and unsent: "All sent" would be untrue. */
    beingChecked: (left: number) => `${many(left, 'mission')} ${left === 1 ? 'is' : 'are'} being checked.`,
    coach: 'You have sent everything. Your coach is confirming your certificate.',
    attendance: (came: number, of: number, need: number) =>
      `All sent. You joined ${came} of ${many(of, 'live class', 'live classes')}. The certificate needs ${need}.`,
    soon: 'Your certificate is being made. Look again in a little while.',
    takenBack: 'Your coach has taken back your certificate.',
    /**
     * Where the batch lets an assignment be missed and one is still open and unsent: enough is sent for the
     * certificate, and "all sent" would stand right above "Complete Mission 3".
     */
    enough: {
      course: 'You have sent enough. Your certificate comes after the last live class.',
      counting: "You have sent enough. Your certificate comes once the last class's attendance is counted.",
      coach: 'You have sent enough. Your coach is confirming your certificate.',
      attendance: (came: number, of: number, need: number) =>
        `You have sent enough. You joined ${came} of ${many(of, 'live class', 'live classes')}. The certificate needs ${need}.`,
    },
  },

  next: {
    join: 'Join the live class',
    liveNow: 'Live now',
    liveToday: (iso: string, now: number) => `${whenWords(iso, now)} · ${inWords(iso, now)}`,
    noLink: 'Your coach will send the Zoom link',
    zoomName: { before: 'In Zoom, keep your name as ', after: '. That is how you are counted.' },
    /** The same advice for a student whose name the app does not have yet: there is none to show. */
    zoomNoName: 'In Zoom, use your own full name. That is how you are counted.',
    again: (a: { mission_number: number | null; title: string }) =>
      a.mission_number ? `Send Mission ${a.mission_number} again` : `Send “${a.title}” again`,
    againNoNote: 'Your coach asked for a small change.',
    againButton: 'Send again',
    /** After graduating, a send-again is a favour, not a condition. */
    better: (a: { mission_number: number | null; title: string }) =>
      `Your coach asked for a better ${a.mission_number ? `Mission ${a.mission_number}` : `“${a.title}”`}. Your certificate stays.`,
    send: (a: { mission_number: number | null; title: string }) => `Complete ${workName(a)}`,
    catchUp: (a: { mission_number: number | null; title: string }) => `Catch up: ${a.mission_number ? `Mission ${a.mission_number}` : a.title}`,
    sendButton: 'Submit my work',
    due: (iso: string, now: number) => {
      const words = dueWords(iso, now)
      return `${words[0]!.toUpperCase()}${words.slice(1)} · ${weekDay(iso)}`
    },
    noDue: 'Send it when you are ready.',
    wasDue: (iso: string) => `It was due ${weekDay(iso)}. You can still send it.`,
    fromBefore: 'From before you joined. Send it when you can.',
    allDone: (iso: string, now: number) => `All done. Next live class: ${whenWords(iso, now)}`,
  },

  missions: {
    title: 'Missions',
    thisMonth: 'This month',
    otherMonths: 'Other months',
    monthly: 'Monthly mission',
    monthlyOf: (iso: string) => `Monthly mission · ${monthName(iso)}`,
    weekly: 'Every week',
    rowDate: (number: number, iso: string | null) => (iso ? `Mission ${number} · ${weekDay(iso)}` : `Mission ${number}`),
    pageDate: (number: number, iso: string | null) => (iso ? `Mission ${number} · ${weekDay(iso)}, ${clock(iso)}` : `Mission ${number}`),
    none: (number: number) => `There is no Mission ${number} in this batch.`,
    back: 'Missions',
  },

  /** One line for a mission's live class. `short` is the form used beside the words for the work. */
  live: {
    came: { long: 'You came and stayed till the end', short: 'Came' },
    left: { long: 'You left before the end', short: 'Left early' },
    notCounted: { long: 'You were not counted in this live class', short: 'Not counted' },
    counting: { long: 'Attendance is being counted', short: 'Being counted' },
    before: { long: 'Before you joined', short: 'Before you joined' },
    now: 'Live now',
    /** In a list whose row already carries the day: "Live class today 8 pm", "Live class in 5 days · 8 pm". */
    soon: (iso: string, now: number) => {
      const gap = dayGap(iso, now)
      if (gap < 0) return `Live class ${whenWords(iso, now)}`
      return gap <= 1 ? `Live class ${whenWords(iso, now).replace(/^T/, 't')}` : `Live class in ${gap} days · ${clock(iso)}`
    },
    noDate: 'Date to come',
    heading: 'Live class',
    when: (iso: string, now: number) => `${whenWords(iso, now)} · ${inWords(iso, now)}`,
    length: (minutes: string) => `${minutes} on Zoom. Stay till the end for full points.`,
    noDateLong: 'Your coach will set the date.',
    cameLong: 'You came and stayed till the end.',
    leftLong: 'You came, and left before the end.',
    notCountedLong: 'You were not counted in this live class.',
    countingLong: 'Attendance is being counted. It shows here soon.',
    beforeLong: 'This live class ran before you joined.',
    times: (joined: string, left: string, minutes: string) => `Joined ${clock(joined)} · left ${clock(left)} · ${minutes}`,
    wereYouThere: 'Were you there?',
    tellCoach: 'Tell your coach',
    recording: 'Watch the recording',
    howTo: 'How-to for this mission',
    watch: 'Watch: what to do',
  },

  work: {
    heading: 'Your mission',
    sent: 'sent',
    passed: 'complete',
    toSend: 'to complete',
    again: 'send it again',
    send: 'Send',
    sendThis: 'Submit my work',
    sendAgain: 'Send again',
    change: 'Change what I sent',
    whatToSend: (proof: string) => `Send: ${proof}`,
    opensAfterLive: 'Opens after the live class',
    notOpen: 'Not open yet',
    opensOn: (iso: string, now: number) => `Opens ${whenWords(iso, now)}`,
    due: (iso: string, now: number) => {
      const words = dueWords(iso, now)
      return `${words[0]!.toUpperCase()}${words.slice(1)} · ${weekDay(iso)}, ${clock(iso)}`
    },
    wasDue: (iso: string) => `It was due ${weekDay(iso)}. You can still send it.`,
    sentOn: (iso: string) => `Sent ${weekDay(iso)}, ${clock(iso)}`,
    sentTimes: (count: number) => `sent ${count} times`,
    showPhotos: 'Show',
    readMore: 'Read the details',
    readLess: 'Hide the details',
    /** What to submit, as icons with a word each. */
    chips: { photos: (min: number, max: number) => (min > 1 ? `${min}+ photos` : max === 1 ? '1 photo' : 'Photos'), link: 'Link', answer: 'Short answer' },
    steps: { live: 'Live class', work: 'Submit', done: 'Complete' },
    sentFiles: (count: number, photosOnly: boolean) => `${many(count, photosOnly ? 'photo' : 'file')} sent`,
    openPdf: 'Open PDF',
    couldNotLoad: 'Could not load',
    removed: (count: number, iso: string) => `${many(count, 'photo')} · removed on ${shortDay(iso)} · result kept`,
    notHere: 'This mission is not in your batch.',
    howTo: 'How to',
    stuck: 'Stuck? Message your coach',
    /** Rule 6, in the student's words. */
    keep: (days: number) => `Your photos are removed ${many(days, 'day')} after they pass. Your result and points stay.`,
    proof: {
      photos: (min: number, max: number) => {
        const count = min === max ? `${max}` : min > 0 ? `${min} to ${max}` : `up to ${max}`
        return `${count} photo${max === 1 ? '' : 's'}, screenshots or PDFs`
      },
      link: 'a link (YouTube, Google Drive or any page)',
      linkIfAny: 'a link if you have one (YouTube, Google Drive or any page)',
      answer: 'a short written answer',
    },
  },

  check: {
    checking: 'Checking it. Usually under a minute.',
    stillChecking: 'Still checking. You can close the app. The result will be here.',
    withCoach: 'Your coach will check this one. Nothing more to do for now.',
    passed: 'Passed',
    again: 'Please send it again',
    whatToChange: 'What to change',
    score: (score: number) => `${score}/10`,
    coachSaid: (name: string | null) => (name ? `Coach ${name}` : 'Your coach'),
    confirmed: (name: string | null, iso: string) => `${name ? `Coach ${name}` : 'Your coach'} confirmed · ${shortDay(iso)}`,
    video: 'For a video, only the link and its title are checked, not the video itself.',
    yes: 'Yes',
    notYet: 'Not yet',
  },

  send: {
    addPhotos: 'Add photos, screenshots or a PDF',
    added: (count: number, min: number, max: number) =>
      min > 0 ? `${count} of ${min} added${max > min ? ` · up to ${max}` : ''}` : count > 0 ? `${count} added · up to ${max}` : `Camera or gallery · up to ${max}`,
    gettingReady: (count: number) => `Getting ${many(count, 'photo')} ready…`,
    removePhoto: (index: number) => `Remove photo ${index}`,
    linkLabel: 'A link',
    linkIfAny: ', if you have one',
    linkPlaceholder: 'YouTube, Google Drive or any page',
    paste: 'Paste',
    pasteBlocked: 'Your phone did not let us read the clipboard. Press and hold the box, then Paste.',
    linkBad: 'That does not look like a web link. Copy it from the Share button or the address bar.',
    linkYoutube: 'YouTube link',
    linkDrive: 'Google Drive link. Share it as “Anyone with the link”.',
    linkWeb: 'Web link. Make sure anyone can open it.',
    answerLabel: 'Your answer',
    noteLabel: 'A note (optional)',
    answerPlaceholder: 'Write your answer here',
    notePlaceholder: 'Anything your coach should know',
    button: 'Send',
    sending: (loaded: number, total: number) => (total > 0 ? `Sending · ${progressWords(loaded, total)}` : 'Sending…'),
    saving: 'Saving…',
    keepOpen: 'Keep this screen open',
    tryAgain: 'Try again',
    atLeastOne: 'Add at least one: photos, a link or a note',
    morePhotos: (count: number) => `Add ${many(count, 'more photo')} to send.`,
    needLink: 'Add your link to send.',
    needAnswer: 'Write your answer to send.',
    preparing: 'Getting your photos ready…',
    tooMany: (max: number, kept: number) => `At most ${many(max, 'file')}. The first ${kept} were added.`,
    full: (max: number) => `You have added ${many(max, 'file')}. Remove one to add another.`,
    pdfTooBig: 'That PDF is larger than 8 MB. Put it on Google Drive and paste the link below.',
    photoTooBig: 'One photo is too large even after making it smaller. Pick another.',
    wrongType: (name: string) => `“${name}” cannot be sent. Use a photo, a screenshot or a PDF.`,
    cannotOpen: 'This photo could not be opened here. Save it as a JPG and try again.',
    totalTooBig: 'These are more than 40 MB together. Remove one, or put the big file on Google Drive and paste the link.',
    noInternet: 'No internet. Your photos are safe here. Try again when you have network.',
    slow: 'The internet is slow. Nothing is lost.',
    failed: 'We could not send it. Nothing is lost.',
    notOpenYet: 'This mission is not open yet.',
    passedAlready: 'This one has passed. There is nothing more to send.',
    earlier: 'What you sent before',
    keepThese: 'Keep these',
    replace: 'Replace',
    kept: 'Kept. Add or remove photos below.',
    keeping: (done: number, of: number) => `Getting your earlier photos… ${done} of ${of}`,
    keepFailed: 'Could not get your earlier photos. Please add them again.',
    earlierRemoved: 'Your earlier photos were removed. Please add them again.',
    chooseEarlier: 'First choose: keep your earlier photos, or replace them.',
    backTo: (number: number | null) => (number ? `Mission ${number}` : 'Home'),
  },

  sent: {
    title: 'Sent',
    count: (done: number, needed: number, left: number) => (left > 0 ? `${done} of ${needed} · ${left} to go` : `${done} of ${needed}`),
    countsOncePassed: 'It counts once it passes.',
    /** Under the title "Sent": together they read "Sent · 12 of 12. We are checking it. Your certificate comes right after." */
    last: (done: number, needed: number) => `${done} of ${needed}. We are checking it. Your certificate comes right after.`,
    viewCertificate: 'View my certificate',
  },

  points: {
    title: 'How you earn points',
    live: 'Come to the live class',
    tillEnd: 'Stay till the end',
    onTime: 'Complete the mission on time',
    late: 'Send it after the deadline',
    bonus: 'Quality bonus, up to',
    streak: 'Each week in a row',
    earned: {
      live: 'Live class',
      tillEnd: 'Till the end',
      work: 'Mission',
      waiting: 'waiting',
      toEarn: 'to earn',
      notCounted: 'not counted',
      notThisTime: 'not this time',
    },
  },

  certificate: {
    title: 'Certificate',
    yours: 'Your certificate',
    drawing: 'Drawing your certificate…',
    failed: 'Could not finish your certificate. Check your internet.',
    nameIs: 'Your name on the certificate:',
    nameRight: 'Yes, it is right',
    nameChange: 'Change it',
    nameLabel: 'Your name, as it should be printed',
    nameOnce: (name: string) => `You can change your name one time only. Save “${name}”?`,
    nameSave: 'Save this name',
    nameSaveShort: 'Save',
    nameBad: 'Use letters only: your first and last name.',
    nameSame: 'This is the name already on it.',
    nameWrong: 'Name wrong? Message your coach',
    nameFix: 'Change the spelling of my name',
    hold: 'Or press and hold the picture to save it',
    save: 'Save to phone',
    share: 'Share',
    pdf: 'PDF for printing',
    number: (number: string, iso: string) => `Certificate ${number} · ${longDay(iso)}`,
    need: (left: number) => `Complete ${many(left, 'more mission')} to get your certificate`,
    notYet: 'Your certificate is not ready yet.',
    meRow: 'Certificate',
    meView: 'View',
    meToGo: (left: number) => `${left} to go`,
    /** The picture's label. With no name that is a person's (the list's stand-in), it is "Certificate" alone. */
    alt: (name: string | null) => (name ? `Certificate of ${name}` : 'Certificate'),
  },

  moment: {
    title: 'You graduated!',
    line: (program: string) => `You finished ${program}. Your certificate is ready.`,
    view: 'View my certificate',
  },

  leaders: {
    title: 'Leaders',
    allTime: 'All time',
    which: 'Which board',
    notStarted: 'The board starts after the first live class.',
    behind: (rank: number, gap: number, name: string) => `You are ${ordinal(rank)} · ${many(gap, 'point')} behind ${name}`,
    level: (rank: number, name: string) => `You are ${ordinal(rank)} · level with ${name}`,
    ahead: (rank: number, gap: number, name: string) => `You are ${ordinal(rank)} · ${many(gap, 'point')} ahead of ${name}`,
    alone: (rank: number) => `You are ${ordinal(rank)}`,
    you: ' (you)',
    came: (came: number, of: number) => `${came} of ${many(of, 'live class', 'live classes')}`,
    pts: (points: number) => `${num(points)} pts`,
    showAll: (count: number) => `Show all ${count}`,
  },

  me: {
    title: 'Me',
    signOut: 'Sign out',
    signOutAsk: 'Sign out on this phone?',
    signOutNote: 'You can sign in again with your mobile number.',
  },

  check_page: {
    real: 'This certificate is real',
    notValid: 'This certificate is no longer valid.',
    notValidNote: 'It was taken back by the people who gave it.',
    unknown: 'We could not find a certificate with this code.',
    unknownNote: 'Check the code printed on the certificate and try again.',
    name: 'Name',
    program: 'Course',
    batch: 'Batch',
    givenBy: 'Given by',
    date: 'Given on',
    number: 'Number',
    save: 'Save',
    checking: 'Checking this certificate…',
    pageTitle: 'Certificate check',
  },

  /** What "Message your coach" opens with. The blank at the end is for them to finish. */
  toCoach: {
    /** Without a name (the list had none for them yet), they are a student of the batch, by their number. */
    hello: (name: string | null, batch: string, last4: string) =>
      `Hi, I am ${name ? `${name} from` : 'a student of'} ${batch}${last4 ? ` (my number ends ${last4})` : ''}.`,
    help: 'I need help with ',
    confirm: 'I have completed every mission. Could you confirm my certificate?',
    attendance: 'I have completed every mission. Could you check my live class attendance for the certificate?',
    takenBack: 'My certificate was taken back. Could you tell me why?',
    iWasThere: (number: number, iso: string | null) => `I was in Mission ${number}${iso ? ` on ${shortDay(iso)}` : ''}. My name in Zoom was `,
    name: 'The name on my certificate is wrong. It should be: ',
    work: (a: { mission_number: number | null; title: string }) => `I need help with ${workName(a)}.`,
    subject: (batch: string) => `Help with ${batch}`,
  },
} as const

export { many, num }
