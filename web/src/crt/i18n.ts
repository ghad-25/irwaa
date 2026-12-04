/**
 * Bilingual strings for the CRT tool. Arabic is the default product language.
 * Numbers are always rendered with Western digits (toFixed), as requested.
 */
import type { QualityCode, QualityIssue } from './signal';

export type Lang = 'ar' | 'en';

export interface CrtStrings {
  title: string;
  disclaimer: string;
  modeVideo: string;
  modeManual: string;
  modeLabel: string;
  howTo: string;
  steps: string[];
  pickVideo: string;
  pickHint: string;
  loadingVideo: string;
  roiHelp: string;
  roiLabel: string;
  roiSize: string;
  previewTime: string;
  analyze: string;
  decoding: string;
  cancel: string;
  seconds: string;
  crt: string;
  normal: string;
  delayed: string;
  thresholdNote: string;
  highConfidence: string;
  lowConfidence: string;
  why: string;
  useResult: string;
  retake: string;
  resultSent: string;
  notMeasurable: string;
  tryManual: string;
  videoError: string;
  manualHelp: string;
  start: string;
  stop: string;
  running: string;
  plotTitle: string;
  plotRaw: string;
  plotSmooth: string;
  release: string;
  recovery: string;
  reference: string;
  timeAxis: string;
  redder: string;
  paler: string;
  plotSummary: (release: string, recovery: string, crt: string) => string;
  method: string;
  methodVideo: string;
  methodManual: string;
  refFrom: Record<'baseline' | 'plateau' | 'fit', string>;
  estimated: string;
  frames: (n: number, fps: string) => string;
  issues: Record<QualityCode, (v?: number) => string>;
}

const f1 = (v?: number) => (v === undefined || !Number.isFinite(v) ? '?' : v.toFixed(1));
const f2 = (v?: number) => (v === undefined || !Number.isFinite(v) ? '?' : v.toFixed(2));
const int = (v?: number) => (v === undefined || !Number.isFinite(v) ? '?' : String(Math.round(v)));

const en: CrtStrings = {
  title: 'Capillary refill time (CRT)',
  disclaimer: 'Research prototype, not a medical device. Always confirm at the bedside.',
  modeVideo: 'Video',
  modeManual: 'Manual timer',
  modeLabel: 'Measurement method',
  howTo: 'How to record',
  steps: [
    'Use steady light and keep the phone still (rest it on something). Fill the frame with the pad of the index finger (ventral surface of the distal phalanx).',
    'Start recording 1 to 2 seconds before pressing, so normal skin colour is captured.',
    'Press with a glass slide (or firm fingertip pressure) until the skin blanches, and hold for about 10 seconds.',
    'Release, and keep filming for at least 5 more seconds without moving.',
  ],
  pickVideo: 'Record or choose a video',
  pickHint: 'On a phone this opens the camera. Nothing is uploaded; the video is analysed on this device.',
  loadingVideo: 'Opening video…',
  roiHelp: 'Drag the square onto the area that blanches. Arrow keys move it.',
  roiLabel: 'Measurement area',
  roiSize: 'Square size',
  previewTime: 'Preview frame',
  analyze: 'Analyse',
  decoding: 'Reading frames',
  cancel: 'Cancel',
  seconds: 's',
  crt: 'CRT',
  normal: 'Normal',
  delayed: 'Delayed',
  thresholdNote: 'Threshold: more than 3.0 s is abnormal (ANDROMEDA-SHOCK).',
  highConfidence: 'High confidence',
  lowConfidence: 'Low confidence',
  why: 'Why',
  useResult: 'Use this result',
  retake: 'Retake',
  resultSent: 'Result sent.',
  notMeasurable: 'Could not measure CRT from this video.',
  tryManual: 'Retake the video, or use the manual timer.',
  videoError: 'This video could not be read in the browser. Try an MP4 (H.264) recording, or use the manual timer.',
  manualHelp: 'Tap Start the moment you release the pressure, and Stop when the colour has returned.',
  start: 'Start (release)',
  stop: 'Stop (colour back)',
  running: 'Timing…',
  plotTitle: 'Blanching signal',
  plotRaw: 'Per frame',
  plotSmooth: 'Smoothed',
  release: 'Release',
  recovery: '90% recovery',
  reference: 'Reference',
  timeAxis: 'Time (s)',
  redder: 'redder',
  paler: 'paler',
  plotSummary: (r, c, s) => `Release at ${r} s, 90% recovery at ${c} s, CRT ${s} s.`,
  method: 'Method',
  methodVideo: 'Video analysis',
  methodManual: 'Manual timer',
  refFrom: {
    baseline: 'reference: skin colour before the press',
    plateau: 'reference: skin colour at the end of the video',
    fit: 'reference: extrapolated from the recovery curve',
  },
  estimated: 'estimated',
  frames: (n, fps) => `${n} frames, ${fps} fps`,
  issues: {
    too_short: (v) => `Video too short (${f1(v)} s). Record at least 4 s in total and 2 s after release.`,
    low_fps: (v) => `Frame rate too low (${f1(v)} fps). At least 10 fps is needed.`,
    shallow_blanching: () => 'Blanching is too faint to measure reliably. Press firmly and check the lighting.',
    saturated: () => 'The area is over-exposed (washed out). Reduce the light or move the flash away.',
    too_dark: () => 'The area is too dark. Add steady light.',
    motion: (v) => `Movement detected (${int(v)} jumps). Keep the phone and the finger still.`,
    no_plateau: () => 'Colour had not settled by the end of the video, so the reference level was extrapolated. Film longer after release.',
    no_recovery: () => 'Colour did not return to 90% within the video. The value is an estimate or a lower bound.',
    no_release: () => 'The release moment could not be found. Make sure the video shows the press and the release.',
    reference_mismatch: () => 'Skin colour before and after the test differs. The lighting may have changed.',
    noisy: (v) => `The signal is noisy (about ±${f2(v)} s). Use steadier light or repeat.`,
  },
};

const ar: CrtStrings = {
  title: 'زمن امتلاء الشعيرات الدموية (CRT)',
  disclaimer: 'نموذج بحثي أولي وليس جهازًا طبيًا. تحقّق دائمًا بالفحص السريري.',
  modeVideo: 'فيديو',
  modeManual: 'مؤقّت يدوي',
  modeLabel: 'طريقة القياس',
  howTo: 'طريقة التصوير',
  steps: [
    'استخدم إضاءة ثابتة وثبّت الهاتف (اسنده على سطح). اجعل باطن السُّلامى البعيدة لإصبع السبابة يملأ الإطار.',
    'ابدأ التسجيل قبل الضغط بثانية أو ثانيتين لالتقاط لون الجلد الطبيعي.',
    'اضغط بشريحة زجاجية (أو بضغط ثابت بطرف الإصبع) حتى يبيضّ الجلد، واستمر نحو 10 ثوانٍ.',
    'ارفع الضغط وتابع التصوير 5 ثوانٍ على الأقل دون تحريك.',
  ],
  pickVideo: 'سجّل فيديو أو اختره',
  pickHint: 'على الهاتف تُفتح الكاميرا. لا يُرفع أي شيء؛ يُحلَّل الفيديو على هذا الجهاز.',
  loadingVideo: 'جارٍ فتح الفيديو…',
  roiHelp: 'اسحب المربع إلى المنطقة التي ابيضّت. يمكن تحريكه بمفاتيح الأسهم.',
  roiLabel: 'منطقة القياس',
  roiSize: 'حجم المربع',
  previewTime: 'إطار المعاينة',
  analyze: 'حلّل',
  decoding: 'جارٍ قراءة الإطارات',
  cancel: 'إلغاء',
  seconds: 'ث',
  crt: 'CRT',
  normal: 'طبيعي',
  delayed: 'متأخر',
  thresholdNote: 'الحد: أكثر من 3.0 ثوانٍ يُعدّ غير طبيعي (دراسة ANDROMEDA-SHOCK).',
  highConfidence: 'ثقة عالية',
  lowConfidence: 'ثقة منخفضة',
  why: 'السبب',
  useResult: 'اعتمد هذه النتيجة',
  retake: 'أعد القياس',
  resultSent: 'تم إرسال النتيجة.',
  notMeasurable: 'تعذّر قياس زمن الامتلاء من هذا الفيديو.',
  tryManual: 'أعد التصوير، أو استخدم المؤقّت اليدوي.',
  videoError: 'تعذّرت قراءة هذا الفيديو في المتصفح. جرّب تسجيلًا بصيغة MP4 (H.264)، أو استخدم المؤقّت اليدوي.',
  manualHelp: 'اضغط «ابدأ» لحظة رفع الضغط، واضغط «أوقف» عند عودة اللون.',
  start: 'ابدأ (رفع الضغط)',
  stop: 'أوقف (عاد اللون)',
  running: 'جارٍ التوقيت…',
  plotTitle: 'إشارة الابيضاض',
  plotRaw: 'كل إطار',
  plotSmooth: 'بعد التنعيم',
  release: 'رفع الضغط',
  recovery: 'استعادة 90%',
  reference: 'المرجع',
  timeAxis: 'الزمن (ث)',
  redder: 'أكثر احمرارًا',
  paler: 'أكثر شحوبًا',
  plotSummary: (r, c, s) => `رفع الضغط عند ${r} ث، واستعادة 90% عند ${c} ث، وزمن الامتلاء ${s} ث.`,
  method: 'الطريقة',
  methodVideo: 'تحليل الفيديو',
  methodManual: 'مؤقّت يدوي',
  refFrom: {
    baseline: 'المرجع: لون الجلد قبل الضغط',
    plateau: 'المرجع: لون الجلد في نهاية الفيديو',
    fit: 'المرجع: مُقدَّر من منحنى الاستعادة',
  },
  estimated: 'تقديري',
  frames: (n, fps) => `${n} إطارًا، ${fps} إطار/ث`,
  issues: {
    too_short: (v) => `الفيديو قصير جدًا (${f1(v)} ث). سجّل 4 ثوانٍ على الأقل، منها ثانيتان بعد رفع الضغط.`,
    low_fps: (v) => `معدل الإطارات منخفض (${f1(v)} إطار/ث). يلزم 10 إطارات/ث على الأقل.`,
    shallow_blanching: () => 'الابيضاض خفيف جدًا للقياس الموثوق. اضغط بثبات وتحقّق من الإضاءة.',
    saturated: () => 'المنطقة مفرطة الإضاءة. خفّف الضوء أو أبعد الفلاش.',
    too_dark: () => 'المنطقة مظلمة جدًا. أضف إضاءة ثابتة.',
    motion: (v) => `رُصدت حركة (${int(v)} قفزات). ثبّت الهاتف والإصبع.`,
    no_plateau: () => 'لم يستقر اللون قبل نهاية الفيديو، فقُدِّر المستوى المرجعي. صوّر مدة أطول بعد رفع الضغط.',
    no_recovery: () => 'لم يعد اللون إلى 90% خلال الفيديو. القيمة تقديرية أو حدّ أدنى.',
    no_release: () => 'تعذّر تحديد لحظة رفع الضغط. تأكد أن الفيديو يُظهر الضغط ورفعه.',
    reference_mismatch: () => 'لون الجلد قبل الاختبار يختلف عنه بعده. ربما تغيّرت الإضاءة.',
    noisy: (v) => `الإشارة مشوّشة (نحو ±${f2(v)} ث). استخدم إضاءة أثبت أو أعد القياس.`,
  },
};

export const STRINGS: Record<Lang, CrtStrings> = { en, ar };

export function strings(lang: Lang): CrtStrings {
  return STRINGS[lang] ?? STRINGS.ar;
}

export function issueText(lang: Lang, issue: QualityIssue): string {
  return strings(lang).issues[issue.code](issue.value);
}
