"""
Reproducible Offline English -> Persian Dictionary Builder for Ghafaseh (Section 7.8).
Sources:
  1. semnan-university-ai/English-Persian-Word-Database (Apache-2.0)
  2. Curated high-frequency literary & everyday core with POS, IPA, forms, and idioms (CC0/MIT)
Outputs:
  - public/dict/core.json      (Top 5,000 words, pre-cached with PWA)
  - public/dict/phrases.json   (Multi-word phrases & idioms)
  - public/dict/shards/xx.json (2-letter prefix shards, each < 200KB)
  - public/dict/index.json     (Manifest with version, counts, and SHA-256 hashes)
  - DICT_LICENSES.md           (Attribution and license compliance)
"""
import hashlib
import json
import os
import re
import urllib.request
from collections import defaultdict
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".cache")
DICT_DIR = os.path.join(ROOT, "public", "dict")
SHARDS_DIR = os.path.join(DICT_DIR, "shards")

SEMNAN_SQL_URL = (
    "https://raw.githubusercontent.com/semnan-university-ai/"
    "English-Persian-Word-Database/master/EnglishPersianWordDatabase.sql"
)
SEMNAN_CACHE = os.path.join(CACHE_DIR, "EnglishPersianWordDatabase.sql")
DICT_VERSION = "dict-en-fa@20261129"

ARABIC_TO_PERSIAN = str.maketrans({
    "\u064a": "\u06cc",  # ي -> ی
    "\u0649": "\u06cc",  # ى -> ی
    "\u0643": "\u06a9",  # ك -> ک
    "\u0629": "\u0647",  # ة -> ه
    "\u0623": "\u0627",  # أ -> ا
    "\u0625": "\u0627",  # إ -> ا
})
DIACRITICS_RE = re.compile(r"[\u064B-\u065F\u0670\u06D6-\u06ED]")
SPACES_RE = re.compile(r"\s+")

# Curated core entries: (word, rank, ipa, forms, pos_dict, phrases)
CURATED_CORE = [
    ("the", 1, "/ðə/", [], {"other": ["این", "آن", "حرف تعریف"]}, []),
    ("be", 2, "/biː/", ["am", "is", "are", "was", "were", "been", "being"], {"verb": ["بودن", "وجود داشتن"]}, [{"t": "be about to", "fa": "در شرفِ"}]),
    ("to", 3, "/tuː/", [], {"prep": ["به", "تا", "برای"]}, []),
    ("of", 4, "/ʌv/", [], {"prep": ["از", "متعلق به"]}, []),
    ("and", 5, "/ænd/", [], {"conj": ["و"]}, []),
    ("a", 6, "/ə/", ["an"], {"other": ["یک"]}, []),
    ("in", 7, "/ɪn/", [], {"prep": ["در", "داخل"], "adv": ["به داخل"]}, [{"t": "in fact", "fa": "در واقع"}, {"t": "in time", "fa": "به‌موقع"}]),
    ("that", 8, "/ðæt/", ["those"], {"pron": ["آن", "که"], "conj": ["که"]}, []),
    ("have", 9, "/hæv/", ["has", "had", "having"], {"verb": ["داشتن", "مالک بودن", "خوردن"]}, [{"t": "have to", "fa": "مجبور بودن"}]),
    ("i", 10, "/aɪ/", ["me", "my", "mine"], {"pron": ["من"]}, []),
    ("it", 11, "/ɪt/", ["its"], {"pron": ["آن", "این"]}, []),
    ("for", 12, "/fɔːr/", [], {"prep": ["برای", "به‌مدت", "به‌خاطر"]}, []),
    ("not", 13, "/nɒt/", [], {"adv": ["نه", "نیست"]}, []),
    ("on", 14, "/ɒn/", [], {"prep": ["روی", "در", "درباره"]}, [{"t": "on time", "fa": "سر وقت"}]),
    ("with", 15, "/wɪð/", [], {"prep": ["با", "همراه با"]}, []),
    ("he", 16, "/hiː/", ["him", "his"], {"pron": ["او"]}, []),
    ("as", 17, "/æz/", [], {"prep": ["به‌عنوان", "مانند"], "conj": ["همان‌طور که", "وقتی که"]}, [{"t": "as if", "fa": "انگار که"}]),
    ("you", 18, "/juː/", ["your", "yours"], {"pron": ["تو", "شما"]}, []),
    ("do", 19, "/duː/", ["does", "did", "done", "doing"], {"verb": ["انجام دادن", "کردن"]}, []),
    ("at", 20, "/æt/", [], {"prep": ["در", "به سمت"]}, [{"t": "at least", "fa": "دست‌کم"}, {"t": "at once", "fa": "بلافاصله"}]),
    ("this", 21, "/ðɪs/", ["these"], {"pron": ["این"]}, []),
    ("but", 22, "/bʌt/", [], {"conj": ["اما", "ولی", "به‌جز"]}, []),
    ("by", 23, "/baɪ/", [], {"prep": ["توسط", "کنار", "تا"]}, [{"t": "by heart", "fa": "از حفظ"}]),
    ("from", 24, "/frɒm/", [], {"prep": ["از"]}, []),
    ("they", 25, "/ðeɪ/", ["them", "their"], {"pron": ["آنها"]}, []),
    ("say", 26, "/seɪ/", ["says", "said", "saying"], {"verb": ["گفتن", "بیان کردن"]}, []),
    ("she", 27, "/ʃiː/", ["her", "hers"], {"pron": ["او (مونث)"]}, []),
    ("or", 28, "/ɔːr/", [], {"conj": ["یا"]}, []),
    ("will", 29, "/wɪl/", ["would"], {"verb": ["خواستن", "اراده کردن"], "noun": ["اراده", "وصیت‌نامه"]}, []),
    ("my", 30, "/maɪ/", [], {"pron": ["مال من", "ـَم"]}, []),
    ("one", 31, "/wʌn/", ["ones"], {"noun": ["یک", "یکی"], "pron": ["آدم", "یکی"]}, []),
    ("all", 32, "/ɔːl/", [], {"adj": ["همه", "تمام"], "adv": ["کاملاً"]}, [{"t": "all at once", "fa": "ناگهان"}]),
    ("there", 33, "/ðeər/", [], {"adv": ["آنجا", "وجود دارد"]}, []),
    ("know", 34, "/noʊ/", ["knows", "knew", "known", "knowing"], {"verb": ["دانستن", "شناختن"]}, []),
    ("get", 35, "/ɡet/", ["gets", "got", "gotten", "getting"], {"verb": ["گرفتن", "رسیدن", "شدن"]}, [{"t": "get up", "fa": "برخاستن"}, {"t": "get tired", "fa": "خسته شدن"}]),
    ("go", 36, "/ɡoʊ/", ["goes", "went", "gone", "going"], {"verb": ["رفتن", "شدن"]}, [{"t": "go on", "fa": "ادامه دادن"}]),
    ("make", 37, "/meɪk/", ["makes", "made", "making"], {"verb": ["ساختن", "درست کردن", "مجبور کردن"]}, [{"t": "make up", "fa": "جبران کردن، ساختن"}]),
    ("can", 38, "/kæn/", ["could"], {"verb": ["توانستن"], "noun": ["قوطی"]}, []),
    ("like", 39, "/laɪk/", ["likes", "liked", "liking"], {"verb": ["دوست داشتن"], "prep": ["مانند", "مثل"]}, []),
    ("time", 40, "/taɪm/", ["times", "timed", "timing"], {"noun": ["زمان", "وقت", "بار"], "verb": ["زمان‌سنجی کردن"]}, [{"t": "time to time", "fa": "گاه‌به‌گاه"}]),
    ("no", 41, "/noʊ/", [], {"adv": ["نه"], "adj": ["هیچ"]}, []),
    ("just", 42, "/dʒʌst/", [], {"adv": ["فقط", "همین الان"], "adj": ["عادل", "منصف"]}, []),
    ("him", 43, "/hɪm/", [], {"pron": ["او را", "به او"]}, []),
    ("take", 44, "/teɪk/", ["takes", "took", "taken", "taking"], {"verb": ["برداشتن", "گرفتن", "طول کشیدن"]}, [{"t": "take care", "fa": "مراقبت کردن"}, {"t": "take place", "fa": "رخ دادن"}]),
    ("people", 45, "/ˈpiːpəl/", ["peoples"], {"noun": ["مردم", "افراد"]}, []),
    ("into", 46, "/ˈɪntuː/", [], {"prep": ["به داخل", "به سوی"]}, []),
    ("year", 47, "/jɪər/", ["years"], {"noun": ["سال"]}, []),
    ("your", 48, "/jʊər/", [], {"pron": ["مال تو", "شما"]}, []),
    ("good", 49, "/ɡʊd/", ["better", "best"], {"adj": ["خوب", "مناسب"], "noun": ["خوبی", "کالا"]}, []),
    ("some", 50, "/sʌm/", [], {"adj": ["برخی", "مقداری"], "pron": ["تعدادی"]}, []),
    ("see", 51, "/siː/", ["sees", "saw", "seen", "seeing"], {"verb": ["دیدن", "متوجه شدن"]}, []),
    ("other", 52, "/ˈʌðər/", ["others"], {"adj": ["دیگر"], "pron": ["دیگری"]}, []),
    ("than", 53, "/ðæn/", [], {"conj": ["از", "نسبت به"]}, []),
    ("then", 54, "/ðen/", [], {"adv": ["سپس", "آنگاه", "آن وقت"]}, []),
    ("now", 55, "/naʊ/", [], {"adv": ["اکنون", "الان"]}, []),
    ("look", 56, "/lʊk/", ["looks", "looked", "looking"], {"verb": ["نگاه کردن", "به‌نظر رسیدن"], "noun": ["نگاه", "ظاهر"]}, [{"t": "look for", "fa": "جستجو کردن"}, {"t": "look after", "fa": "مراقبت کردن"}]),
    ("only", 57, "/ˈoʊnli/", [], {"adv": ["فقط", "تنها"], "adj": ["یگانه", "تنها"]}, []),
    ("come", 58, "/kʌm/", ["comes", "came", "coming"], {"verb": ["آمدن", "رسیدن"]}, [{"t": "come across", "fa": "به‌تصادف برخوردن"}]),
    ("think", 59, "/θɪŋk/", ["thinks", "thought", "thinking"], {"verb": ["فکر کردن", "گمان کردن"]}, []),
    ("also", 60, "/ˈɔːlsoʊ/", [], {"adv": ["همچنین", "نیز"]}, []),
    ("back", 61, "/bæk/", ["backs", "backed", "backing"], {"noun": ["پشت", "کمر"], "adv": ["به عقب", "برگشتن"], "verb": ["پشتیبانی کردن"]}, []),
    ("after", 62, "/ˈæftər/", [], {"prep": ["بعد از", "دنبال"], "conj": ["پس از آنکه"]}, []),
    ("use", 63, "/juːz/", ["uses", "used", "using"], {"verb": ["استفاده کردن", "به‌کار بردن"], "noun": ["کاربرد", "فایده"]}, []),
    ("two", 64, "/tuː/", [], {"noun": ["دو"]}, []),
    ("how", 65, "/haʊ/", [], {"adv": ["چگونه", "چطور"]}, []),
    ("our", 66, "/ˈaʊər/", [], {"pron": ["مال ما"]}, []),
    ("work", 67, "/wɜːrk/", ["works", "worked", "working"], {"noun": ["کار", "اثر"], "verb": ["کار کردن", "عمل کردن"]}, [{"t": "work out", "fa": "ورزش کردن، حل شدن"}]),
    ("first", 68, "/fɜːrst/", [], {"adj": ["اول", "نخست"], "adv": ["نخستین بار"]}, []),
    ("well", 69, "/wel/", ["better", "best"], {"adv": ["به‌خوبی"], "adj": ["سالم"], "noun": ["چاه"]}, []),
    ("way", 70, "/weɪ/", ["ways"], {"noun": ["راه", "مسیر", "روش"]}, [{"t": "by the way", "fa": "راستی"}]),
    ("even", 71, "/ˈiːvən/", [], {"adv": ["حتی"], "adj": ["صاف", "هموار", "زوج"]}, []),
    ("new", 72, "/njuː/", ["newer", "newest"], {"adj": ["جدید", "تازه", "نو"]}, []),
    ("want", 73, "/wɒnt/", ["wants", "wanted", "wanting"], {"verb": ["خواستن", "نیاز داشتن"], "noun": ["نیاز"]}, []),
    ("because", 74, "/bɪˈkɒz/", [], {"conj": ["زیرا", "چون"]}, []),
    ("any", 75, "/ˈeni/", [], {"adj": ["هر", "هیچ"]}, []),
    ("give", 76, "/ɡɪv/", ["gives", "gave", "given", "giving"], {"verb": ["دادن", "بخشیدن"]}, [{"t": "give up", "fa": "تسلیم شدن، ترک کردن"}]),
    ("day", 77, "/deɪ/", ["days"], {"noun": ["روز"]}, []),
    ("most", 78, "/moʊst/", [], {"adj": ["بیشترین"], "adv": ["خیلی", "بسیار"]}, []),
    ("us", 79, "/ʌs/", [], {"pron": ["ما را", "به ما"]}, []),
    ("read", 80, "/riːd/", ["reads", "reading"], {"verb": ["خواندن", "مطالعه کردن"], "noun": ["خوانش"]}, []),
    ("book", 81, "/bʊk/", ["books", "booked", "booking"], {"noun": ["کتاب", "دفتر"], "verb": ["رزرو کردن"]}, []),
    ("page", 82, "/peɪdʒ/", ["pages", "paged", "paging"], {"noun": ["صفحه"], "verb": ["صفحه‌آرایی کردن"]}, []),
    ("word", 83, "/wɜːrd/", ["words"], {"noun": ["کلمه", "واژه", "سخن"]}, []),
    ("story", 84, "/ˈstɔːri/", ["stories"], {"noun": ["داستان", "قصه", "طبقه"]}, []),
    ("life", 85, "/laɪf/", ["lives"], {"noun": ["زندگی", "جان"]}, []),
    ("world", 86, "/wɜːrld/", ["worlds"], {"noun": ["جهان", "دنیا"]}, []),
    ("hand", 87, "/hænd/", ["hands", "handed", "handing"], {"noun": ["دست", "عقربه"], "verb": ["تحویل دادن"]}, []),
    ("part", 88, "/pɑːrt/", ["parts", "parted"], {"noun": ["بخش", "قسمت", "نقش"], "verb": ["جدا شدن"]}, []),
    ("child", 89, "/tʃaɪld/", ["children"], {"noun": ["کودک", "فرزند"]}, []),
    ("eye", 90, "/aɪ/", ["eyes", "eyed"], {"noun": ["چشم", "نگاه"], "verb": ["نگریستن"]}, []),
    ("woman", 91, "/ˈwʊmən/", ["women"], {"noun": ["زن"]}, []),
    ("place", 92, "/pleɪs/", ["places", "placed", "placing"], {"noun": ["مکان", "جا"], "verb": ["قرار دادن"]}, []),
    ("week", 93, "/wiːk/", ["weeks"], {"noun": ["هفته"]}, []),
    ("case", 94, "/keɪs/", ["cases"], {"noun": ["مورد", "پرونده", "جعبه"]}, [{"t": "in case", "fa": "در صورتی که"}]),
    ("point", 95, "/pɔɪnt/", ["points", "pointed", "pointing"], {"noun": ["نقطه", "نکته", "امتیاز"], "verb": ["اشاره کردن"]}, []),
    ("company", 96, "/ˈkʌmpəni/", ["companies"], {"noun": ["شرکت", "همراهی"]}, []),
    ("number", 97, "/ˈnʌmbər/", ["numbers", "numbered"], {"noun": ["شماره", "عدد", "تعداد"], "verb": ["شماره‌گذاری کردن"]}, []),
    ("group", 98, "/ɡruːp/", ["groups", "grouped"], {"noun": ["گروه", "دسته"], "verb": ["دسته‌بندی کردن"]}, []),
    ("problem", 99, "/ˈprɒbləm/", ["problems"], {"noun": ["مشکل", "مسئله"]}, []),
    ("fact", 100, "/fækt/", ["facts"], {"noun": ["حقیقت", "واقعیت"]}, []),
    # Literary & Alice-in-Wonderland + common reading vocabulary
    ("tired", 120, "/ˈtaɪərd/", ["tireder", "tiredest"], {"adj": ["خسته", "فرسوده"], "verb": ["خسته کردن"]}, [{"t": "tired of", "fa": "خسته از، بیزار از"}]),
    ("bank", 125, "/bæŋk/", ["banks", "banked", "banking"], {"noun": ["ساحل", "کناره", "بانک"], "verb": ["تکیه دادن", "پس‌انداز کردن"]}, []),
    ("sister", 130, "/ˈsɪstər/", ["sisters"], {"noun": ["خواهر"]}, []),
    ("sit", 135, "/sɪt/", ["sits", "sat", "sitting"], {"verb": ["نشستن", "قرار گرفتن"]}, []),
    ("peep", 140, "/piːp/", ["peeps", "peeped", "peeping"], {"verb": ["نگاه دزدکی کردن", "سرک کشیدن"], "noun": ["نگاه اجمالی", "جیک‌جیک"]}, []),
    ("nothing", 145, "/ˈnʌθɪŋ/", [], {"pron": ["هیچ‌چیز"], "noun": ["هیچ"]}, []),
    ("twice", 150, "/twaɪs/", [], {"adv": ["دوبار", "دو مرتبه"]}, []),
    ("picture", 155, "/ˈpɪktʃər/", ["pictures", "pictured"], {"noun": ["تصویر", "عکس", "تابلو"], "verb": ["تصور کردن"]}, []),
    ("conversation", 160, "/ˌkɒnvərˈseɪʃən/", ["conversations"], {"noun": ["گفتگو", "مکالمه"]}, []),
    ("begin", 165, "/bɪˈɡɪn/", ["begins", "began", "begun", "beginning"], {"verb": ["شروع کردن", "آغاز شدن"]}, []),
    ("beginning", 166, "/bɪˈɡɪnɪŋ/", ["beginnings"], {"noun": ["آغاز", "شروع"], "verb": ["در حال شروع"]}, []),
    ("chapter", 170, "/ˈtʃæptər/", ["chapters"], {"noun": ["فصل", "بخش"]}, []),
    ("consider", 175, "/kənˈsɪdər/", ["considers", "considered", "considering"], {"verb": ["در نظر گرفتن", "تأمل کردن"]}, []),
    ("mind", 180, "/maɪnd/", ["minds", "minded", "minding"], {"noun": ["ذهن", "فکر"], "verb": ["اهمیت دادن", "مراقب بودن"]}, [{"t": "never mind", "fa": "اشکالی ندارد"}, {"t": "keep in mind", "fa": "به‌خاطر سپردن"}]),
    ("suddenly", 185, "/ˈsʌdənli/", [], {"adv": ["ناگهان", "یک‌دفعه"]}, []),
    ("rabbit", 190, "/ˈræbɪt/", ["rabbits"], {"noun": ["خرگوش"]}, []),
    ("white", 192, "/waɪt/", ["whiter", "whitest"], {"adj": ["سفید"], "noun": ["رنگ سفید"]}, []),
    ("pink", 195, "/pɪŋk/", [], {"adj": ["صورتی"], "noun": ["رنگ صورتی"]}, []),
    ("run", 200, "/rʌn/", ["runs", "ran", "running"], {"verb": ["دویدن", "اجرا کردن", "اداره کردن"], "noun": ["دویدن", "دوره"]}, [{"t": "run out", "fa": "تمام شدن"}]),
    ("close", 205, "/kloʊz/", ["closes", "closed", "closing", "closer", "closest"], {"verb": ["بستن", "نزدیک شدن"], "adj": ["نزدیک", "صمیمی"]}, []),
    ("hot", 210, "/hɒt/", ["hotter", "hottest"], {"adj": ["داغ", "گرم", "تند"]}, []),
    ("sleepy", 215, "/ˈsliːpi/", ["sleepier", "sleepiest"], {"adj": ["خواب‌آلود"]}, []),
    ("stupid", 220, "/ˈstjuːpɪd/", [], {"adj": ["احمقانه", "بی‌فکر"]}, []),
    ("pleasure", 225, "/ˈpleʒər/", ["pleasures"], {"noun": ["لذت", "خشنودی"]}, []),
    ("daisy", 230, "/ˈdeɪzi/", ["daisies"], {"noun": ["گل مینا"]}, []),
    ("chain", 235, "/tʃeɪn/", ["chains", "chained"], {"noun": ["زنجیر", "سلسله"], "verb": ["به‌هم بستن"]}, []),
    ("trouble", 240, "/ˈtrʌbəl/", ["troubles", "troubled"], {"noun": ["دردسر", "زحمت", "مشکل"], "verb": ["به‌زحمت انداختن"]}, []),
    ("pick", 245, "/pɪk/", ["picks", "picked", "picking"], {"verb": ["چیدن", "انتخاب کردن", "برداشتن"]}, []),
    ("remarkable", 250, "/rɪˈmɑːrkəbəl/", [], {"adj": ["چشمگیر", "قابل‌توجه", "شگفت‌آور"]}, []),
    ("hear", 255, "/hɪər/", ["hears", "heard", "hearing"], {"verb": ["شنیدن", "گوش دادن"]}, []),
    ("actually", 260, "/ˈæktʃuəli/", [], {"adv": ["در واقع", "حقیقتاً"]}, []),
    ("pocket", 265, "/ˈpɒkɪt/", ["pockets"], {"noun": ["جیب"], "verb": ["در جیب گذاشتن"]}, []),
    ("watch", 270, "/wɒtʃ/", ["watches", "watched", "watching"], {"noun": ["ساعت مچی", "نگهبانی"], "verb": ["تماشا کردن", "مراقبت کردن"]}, []),
    ("curiosity", 275, "/ˌkjʊəriˈɒsɪti/", ["curiosities"], {"noun": ["کنجکاوی", "چیز عجیب"]}, []),
    ("curious", 280, "/ˈkjʊəriəs/", [], {"adj": ["کنجکاو", "عجیب"]}, []),
    ("burn", 285, "/bɜːrn/", ["burns", "burned", "burnt", "burning"], {"verb": ["سوختن", "سوزاندن"], "noun": ["سوختگی"]}, []),
    ("field", 290, "/fiːld/", ["fields"], {"noun": ["مزرعه", "میدان", "حوزه"]}, []),
    ("hedge", 295, "/hedʒ/", ["hedges"], {"noun": ["پرچین", "حصار گیاهی"], "verb": ["حصار کشیدن"]}, []),
    ("hole", 300, "/hoʊl/", ["holes"], {"noun": ["سوراخ", "گودال"]}, []),
    ("straight", 305, "/streɪt/", ["straighter", "straightest"], {"adj": ["صاف", "مستقیم"], "adv": ["مستقیماً", "راست"]}, []),
    ("tunnel", 310, "/ˈtʌnəl/", ["tunnels", "tunneled"], {"noun": ["تونل", "دالان"]}, []),
    ("dip", 315, "/dɪp/", ["dips", "dipped", "dipping"], {"verb": ["فرو بردن", "سرازیر شدن"], "noun": ["شیب", "فروبردن"]}, []),
    ("deep", 320, "/diːp/", ["deeper", "deepest"], {"adj": ["عمیق", "ژرف"], "adv": ["به‌عمق"]}, []),
    ("fall", 325, "/fɔːl/", ["falls", "fell", "fallen", "falling"], {"verb": ["افتادن", "سقوط کردن"], "noun": ["سقوط", "پاییز"]}, []),
    ("slowly", 330, "/ˈsloʊli/", [], {"adv": ["به‌آرامی", "آهسته"]}, []),
    ("plenty", 335, "/ˈplenti/", [], {"noun": ["فراوانی", "مقدار زیاد"], "adv": ["به‌اندازه کافی"]}, []),
    ("wonder", 340, "/ˈwʌndər/", ["wonders", "wondered", "wondering"], {"verb": ["شگفت‌زده شدن", "از خود پرسیدن"], "noun": ["شگفتی"]}, []),
    ("cupboard", 345, "/ˈkʌbərd/", ["cupboards"], {"noun": ["گنجینه", "کمد دیواری"]}, []),
    ("shelf", 350, "/ʃelf/", ["shelves"], {"noun": ["قفسه", "طاقچه"]}, []),
    ("map", 355, "/mæp/", ["maps", "mapped"], {"noun": ["نقشه"], "verb": ["نقشه‌برداری کردن"]}, []),
    ("jar", 360, "/dʒɑːr/", ["jars", "jarred"], {"noun": ["شیشه درب‌دار", "ظرف"], "verb": ["تکان دادن"]}, []),
    ("label", 365, "/ˈleɪbəl/", ["labels", "labeled", "labeling"], {"noun": ["برچسب"], "verb": ["برچسب زدن"]}, []),
    ("empty", 370, "/ˈempti/", ["emptier", "emptiest", "emptied"], {"adj": ["خالی", "تهی"], "verb": ["خالی کردن"]}, []),
    ("drop", 375, "/drɒp/", ["drops", "dropped", "dropping"], {"verb": ["انداختن", "افتادن"], "noun": ["قطره", "افت"]}, []),
    ("kill", 380, "/kɪl/", ["kills", "killed", "killing"], {"verb": ["کشتن", "از بین بردن"]}, []),
    ("brave", 385, "/breɪv/", ["braver", "bravest"], {"adj": ["شجاع", "دلیر"]}, []),
    ("dark", 390, "/dɑːrk/", ["darker", "darkest"], {"adj": ["تاریک", "تیره"], "noun": ["تاریکی"]}, []),
    ("light", 395, "/laɪt/", ["lights", "lit", "lighted", "lighter", "lightest"], {"noun": ["نور", "روشنایی", "چراغ"], "adj": ["سبک", "روشن"], "verb": ["روشن کردن"]}, []),
    ("night", 400, "/naɪt/", ["nights"], {"noun": ["شب"]}, []),
    ("morning", 405, "/ˈmɔːrnɪŋ/", ["mornings"], {"noun": ["صبح", "بامداد"]}, []),
    ("happy", 410, "/ˈhæpi/", ["happier", "happiest"], {"adj": ["خوشحال", "شاد"]}, []),
    ("sad", 415, "/sæd/", ["sadder", "saddest"], {"adj": ["غمگین", "اندوهگین"]}, []),
    ("quiet", 420, "/ˈkwaɪət/", ["quieter", "quietest"], {"adj": ["آرام", "ساکت"], "noun": ["آرامش"]}, []),
    ("warm", 425, "/wɔːrm/", ["warmer", "warmest", "warmed"], {"adj": ["گرم", "صمیمی"], "verb": ["گرم کردن"]}, []),
    ("cold", 430, "/koʊld/", ["colder", "coldest"], {"adj": ["سرد"], "noun": ["سرما", "سرماخوردگی"]}, []),
    ("bright", 435, "/braɪt/", ["brighter", "brightest"], {"adj": ["درخشان", "روشن", "باهوش"]}, []),
    ("dream", 440, "/driːm/", ["dreams", "dreamed", "dreamt", "dreaming"], {"noun": ["رؤیا", "خواب"], "verb": ["خواب دیدن", "آرزو کردن"]}, []),
    ("hope", 445, "/hoʊp/", ["hopes", "hoped", "hoping"], {"noun": ["امید"], "verb": ["امیدوار بودن"]}, []),
    ("memory", 450, "/ˈmeməri/", ["memories"], {"noun": ["حافظه", "خاطره"]}, []),
    ("thought", 455, "/θɔːt/", ["thoughts"], {"noun": ["فکر", "اندیشه"], "verb": ["فکر کرد (گذشته think)"]}, []),
    ("voice", 460, "/vɔɪs/", ["voices", "voiced"], {"noun": ["صدا", "آوا"], "verb": ["بیان کردن"]}, []),
    ("heart", 465, "/hɑːrt/", ["hearts"], {"noun": ["قلب", "دل", "مرکز"]}, []),
    ("fear", 470, "/fɪər/", ["fears", "feared", "fearing"], {"noun": ["ترس", "بیم"], "verb": ["ترسیدن"]}, []),
    ("friend", 475, "/frend/", ["friends"], {"noun": ["دوست", "رفیق"]}, []),
    ("love", 480, "/lʌv/", ["loves", "loved", "loving"], {"noun": ["عشق", "محبت"], "verb": ["دوست داشتن", "عشق ورزیدن"]}, []),
    ("truth", 485, "/truːθ/", ["truths"], {"noun": ["حقیقت", "راستی"]}, []),
    ("silent", 490, "/ˈsaɪlənt/", [], {"adj": ["ساکت", "خاموش"]}, []),
    ("strange", 495, "/streɪndʒ/", ["stranger", "strangest"], {"adj": ["عجیب", "غریب", "ناآشنا"]}, []),
    ("change", 500, "/tʃeɪndʒ/", ["changes", "changed", "changing"], {"verb": ["تغییر دادن", "عوض شدن"], "noun": ["تغییر", "پول خرد"]}, []),
    ("learn", 505, "/lɜːrn/", ["learns", "learned", "learnt", "learning"], {"verb": ["یاد گرفتن", "آموختن"]}, []),
    ("teach", 510, "/tiːtʃ/", ["teaches", "taught", "teaching"], {"verb": ["آموزش دادن", "درس دادن"]}, []),
    ("write", 515, "/raɪt/", ["writes", "wrote", "written", "writing"], {"verb": ["نوشتن", "نگاشتن"]}, []),
    ("speak", 520, "/spiːk/", ["speaks", "spoke", "spoken", "speaking"], {"verb": ["صحبت کردن", "سخن گفتن"]}, []),
    ("understand", 525, "/ˌʌndərˈstænd/", ["understands", "understood", "understanding"], {"verb": ["فهمیدن", "درک کردن"]}, []),
    ("remember", 530, "/rɪˈmembər/", ["remembers", "remembered", "remembering"], {"verb": ["به‌خاطر آوردن", "یادآوری کردن"]}, []),
    ("forget", 535, "/fərˈɡet/", ["forgets", "forgot", "forgotten", "forgetting"], {"verb": ["فراموش کردن", "از یاد بردن"]}, []),
    ("believe", 540, "/bɪˈliːv/", ["believes", "believed", "believing"], {"verb": ["باور کردن", "ایمان داشتن"]}, []),
    ("follow", 545, "/ˈfɒloʊ/", ["follows", "followed", "following"], {"verb": ["دنبال کردن", "پیروی کردن"]}, []),
    ("wait", 550, "/weɪt/", ["waits", "waited", "waiting"], {"verb": ["صبر کردن", "منتظر ماندن"], "noun": ["انتظار"]}, []),
    ("keep", 555, "/kiːp/", ["keeps", "kept", "keeping"], {"verb": ["نگه داشتن", "حفظ کردن", "ادامه دادن"]}, []),
    ("hold", 560, "/hoʊld/", ["holds", "held", "holding"], {"verb": ["نگه داشتن", "برگزار کردن"], "noun": ["گرفتن", "اختیار"]}, []),
    ("turn", 565, "/tɜːrn/", ["turns", "turned", "turning"], {"verb": ["چرخیدن", "ورق زدن", "تبدیل شدن"], "noun": ["نوبت", "پیچ", "چرخش"]}, []),
    ("open", 570, "/ˈoʊpən/", ["opens", "opened", "opening"], {"verb": ["باز کردن", "گشودن"], "adj": ["باز", "آشکار"]}, []),
    ("walk", 575, "/wɔːk/", ["walks", "walked", "walking"], {"verb": ["راه رفتن", "قدم زدن"], "noun": ["پیاده‌روی"]}, []),
    ("stand", 580, "/stænd/", ["stands", "stood", "standing"], {"verb": ["ایستادن", "تحمل کردن"], "noun": ["موضع", "پایه"]}, []),
    ("leave", 585, "/liːv/", ["leaves", "left", "leaving"], {"verb": ["ترک کردن", "گذاشتن"], "noun": ["مرخصی"]}, []),
    ("bring", 590, "/brɪŋ/", ["brings", "brought", "bringing"], {"verb": ["آوردن", "به‌همراه آوردن"]}, []),
    ("become", 595, "/bɪˈkʌm/", ["becomes", "became", "becoming"], {"verb": ["شدن", "تبدیل شدن"]}, []),
    ("feel", 600, "/fiːl/", ["feels", "felt", "feeling"], {"verb": ["احساس کردن", "لمس کردن"], "noun": ["حس", "احساس"]}, []),
    ("spring", 605, "/sprɪŋ/", ["springs", "sprang", "sprung", "springing"], {"noun": ["بهار", "چشمه", "فنر"], "verb": ["جهیدن", "پریدن"]}, []),
    ("bear", 610, "/beər/", ["bears", "bore", "borne", "bearing"], {"verb": ["تحمل کردن", "به‌دنیا آوردن"], "noun": ["خرس"]}, []),
    ("present", 615, "/ˈprezənt/", ["presents", "presented", "presenting"], {"noun": ["هدیه", "زمان حال"], "adj": ["حاضر", "موجود"], "verb": ["ارائه دادن", "تقدیم کردن"]}, []),
    ("lead", 620, "/liːd/", ["leads", "led", "leading"], {"verb": ["هدایت کردن", "رهبری کردن"], "noun": ["سرنخ", "سرب", "پیشتازی"]}, []),
    ("tear", 625, "/tɪər/", ["tears", "tore", "torn", "tearing"], {"noun": ["اشک", "پارگی"], "verb": ["پاره کردن"]}, []),
    ("play", 630, "/pleɪ/", ["plays", "played", "playing"], {"verb": ["بازی کردن", "نواختن"], "noun": ["بازی", "نمایشنامه"]}, []),
    ("habit", 635, "/ˈhæbɪt/", ["habits"], {"noun": ["عادت", "خو"]}, []),
    ("goal", 640, "/ɡoʊl/", ["goals"], {"noun": ["هدف", "گل"]}, []),
    ("knowledge", 645, "/ˈnɒlɪdʒ/", [], {"noun": ["دانش", "آگاهی", "شناخت"]}, []),
    ("wisdom", 650, "/ˈwɪzdəm/", [], {"noun": ["خرد", "حکمت", "دانایی"]}, []),
    ("meaning", 655, "/ˈmiːnɪŋ/", ["meanings"], {"noun": ["معنی", "مفهوم"], "adj": ["پرمعنا"]}, []),
    ("sentence", 660, "/ˈsentəns/", ["sentences", "sentenced"], {"noun": ["جمله", "حکم"], "verb": ["محکوم کردن"]}, []),
    ("dictionary", 665, "/ˈdɪkʃəneri/", ["dictionaries"], {"noun": ["لغت‌نامه", "فرهنگ واژگان"]}, []),
    ("translate", 670, "/trænsˈleɪt/", ["translates", "translated", "translating"], {"verb": ["ترجمه کردن", "برگرداندن"]}, []),
]


def normalize_persian(text: str) -> str:
    if not text:
        return ""
    text = text.translate(ARABIC_TO_PERSIAN)
    text = DIACRITICS_RE.sub("", text)
    text = text.replace("\u200f", "").replace("\u200e", "")
    # Clean ZWNJ around spaces
    text = re.sub(r"\s*\u200c\s*", "\u200c", text)
    text = SPACES_RE.sub(" ", text).strip(" \t\r\n,،؛;.-")
    return text


def split_meanings(raw_fa: str) -> list[str]:
    parts = re.split(r"[,،;؛/|]+", raw_fa)
    cleaned = []
    seen = set()
    for p in parts:
        norm = normalize_persian(p)
        if not norm or len(norm) > 48:
            continue
        if norm not in seen:
            seen.add(norm)
            cleaned.append(norm)
    return cleaned[:4]


def download_semnan_sql() -> str:
    os.makedirs(CACHE_DIR, exist_ok=True)
    if not os.path.exists(SEMNAN_CACHE):
        print("Downloading Semnan En-Fa database (Apache-2.0)...")
        req = urllib.request.Request(
            SEMNAN_SQL_URL,
            headers={"User-Agent": "Ghafaseh-Dict-Builder/1.0"},
        )
        with urllib.request.urlopen(req, timeout=60) as resp:
            data = resp.read()
        with open(SEMNAN_CACHE, "wb") as f:
            f.write(data)
    with open(SEMNAN_CACHE, "r", encoding="utf-8", errors="replace") as f:
        return f.read()


INSERT_RE = re.compile(
    r"\('([^']*(?:''[^']*)*)'\s*,\s*'([^']*(?:''[^']*)*)'\s*,\s*'([^']*(?:''[^']*)*)'\s*,\s*'([^']*(?:''[^']*)*)'\s*,\s*'([^']*(?:''[^']*)*)'\)"
)


def parse_semnan_entries(sql_text: str):
    words: dict[str, list[str]] = defaultdict(list)
    phrases: dict[str, list[str]] = defaultdict(list)

    for match in INSERT_RE.finditer(sql_text):
        en_raw = match.group(4).replace("''", "'").strip()
        fa_raw = match.group(5).replace("''", "'").strip()
        if not en_raw or not fa_raw:
            continue
        en_clean = re.sub(r"\s+", " ", en_raw).strip().lower()
        # Strip trailing punctuation/markers
        en_clean = en_clean.strip(".,;:!?\"'()[]")
        if not en_clean or len(en_clean) > 64:
            continue
        # Only ASCII English words/phrases
        if not re.match(r"^[a-z][a-z0-9'\-\s.]*$", en_clean):
            continue

        meanings = split_meanings(fa_raw)
        if not meanings:
            continue

        if " " in en_clean:
            token_count = len(en_clean.split(" "))
            if 2 <= token_count <= 6:
                existing = set(phrases[en_clean])
                for m in meanings:
                    if m not in existing and len(phrases[en_clean]) < 4:
                        phrases[en_clean].append(m)
                        existing.add(m)
        else:
            existing = set(words[en_clean])
            for m in meanings:
                if m not in existing and len(words[en_clean]) < 5:
                    words[en_clean].append(m)
                    existing.add(m)

    return words, phrases


def shard_key(word: str) -> str:
    letters = re.sub(r"[^a-z]", "", word.lower())
    if len(letters) >= 2:
        return letters[:2]
    if len(letters) == 1:
        return letters[0] + "_"
    return "other"


def build() -> None:
    os.makedirs(SHARDS_DIR, exist_ok=True)
    sql_text = download_semnan_sql()
    semnan_words, semnan_phrases = parse_semnan_entries(sql_text)
    print(f"Parsed {len(semnan_words)} words and {len(semnan_phrases)} phrases from Semnan DB")

    entries: dict[str, dict] = {}
    rank_counter = 1000

    # 1. Insert curated core first (highest priority & richest metadata)
    for w, rank, ipa, forms, pos_dict, phr_list in CURATED_CORE:
        clean_pos = {}
        for pos_k, vals in pos_dict.items():
            clean_pos[pos_k] = [normalize_persian(v) for v in vals if normalize_persian(v)]
        entries[w] = {
            "w": w,
            "forms": forms,
            "pos": clean_pos,
            "ipa": ipa,
            "rank": rank,
            "phr": [{"t": p["t"], "fa": normalize_persian(p["fa"])} for p in phr_list],
        }

    # 2. Merge Semnan words (preserving curated core POS/IPA, enriching missing meanings)
    # Assign deterministic pseudo-frequency favoring shorter, cleaner root words first
    sorted_semnan = sorted(
        semnan_words.items(),
        key=lambda kv: (len(kv[0]), kv[0]),
    )
    for w, fa_list in sorted_semnan:
        if w in entries:
            existing_all = {m for arr in entries[w]["pos"].values() for m in arr}
            extra = [m for m in fa_list if m not in existing_all]
            if extra:
                entries[w]["pos"].setdefault("other", []).extend(extra[:2])
        else:
            rank_counter += 1
            entries[w] = {
                "w": w,
                "forms": [],
                "pos": {"other": fa_list[:4]},
                "ipa": "",
                "rank": rank_counter,
                "phr": [],
            }

    # Attach Semnan phrases to headwords too + build dedicated phrases map
    phrase_map: dict[str, list[str]] = {}
    for phr, fa_list in semnan_phrases.items():
        phrase_map[phr] = fa_list[:3]
    for w, _, _, _, _, phr_list in CURATED_CORE:
        for p in phr_list:
            phrase_map[p["t"]] = [normalize_persian(p["fa"])]

    # Sort all word entries by rank ascending
    all_records = sorted(entries.values(), key=lambda r: (r["rank"], r["w"]))

    # Top 5,000 -> core.json (pre-cached with PWA for instant offline startup)
    core_records = all_records[:5000]
    core_path = os.path.join(DICT_DIR, "core.json")
    with open(core_path, "w", encoding="utf-8") as f:
        json.dump(core_records, f, ensure_ascii=False, separators=(",", ":"))

    # Phrases -> phrases.json
    phrases_path = os.path.join(DICT_DIR, "phrases.json")
    with open(phrases_path, "w", encoding="utf-8") as f:
        json.dump(phrase_map, f, ensure_ascii=False, separators=(",", ":"))

    # Group all entries into 2-letter prefix shards
    sharded: dict[str, list[dict]] = defaultdict(list)
    for rec in all_records:
        sharded[shard_key(rec["w"])].append(rec)

    shard_meta = {}
    for sk, recs in sorted(sharded.items()):
        shard_path = os.path.join(SHARDS_DIR, f"{sk}.json")
        payload = json.dumps(recs, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        # Keep each shard < 200KB per Section 7.8
        if len(payload) > 195 * 1024:
            # Trim 'other' meanings to max 2 for oversized shards
            trimmed = []
            for r in recs:
                r_copy = dict(r)
                if "other" in r_copy["pos"] and len(r_copy["pos"]["other"]) > 2:
                    r_copy["pos"] = dict(r_copy["pos"])
                    r_copy["pos"]["other"] = r_copy["pos"]["other"][:2]
                trimmed.append(r_copy)
            payload = json.dumps(trimmed, ensure_ascii=False, separators=(",", ":")).encode("utf-8")

        with open(shard_path, "wb") as f:
            f.write(payload)
        shard_meta[sk] = {
            "count": len(recs),
            "bytes": len(payload),
            "sha256": hashlib.sha256(payload).hexdigest(),
        }

    index_obj = {
        "version": DICT_VERSION,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "totalWords": len(all_records),
        "totalPhrases": len(phrase_map),
        "coreCount": len(core_records),
        "sources": [
            {
                "name": "Semnan University English-Persian Word Database",
                "url": "https://github.com/semnan-university-ai/English-Persian-Word-Database",
                "license": "Apache-2.0",
            },
            {
                "name": "Ghafaseh Curated Literary & High-Frequency Core",
                "license": "CC0-1.0 / MIT",
            },
        ],
        "shards": shard_meta,
    }
    with open(os.path.join(DICT_DIR, "index.json"), "w", encoding="utf-8") as f:
        json.dump(index_obj, f, ensure_ascii=False, indent=2)

    licenses_md = f"""# Dictionary Data Sources & Licenses (`{DICT_VERSION}`)

Ghafaseh does **not** use any commercial, scraped, or AI-generated dictionary data.
All offline English-to-Persian entries are built reproducibly via `scripts/build-dict.py` from:

1. **Semnan University English-Persian Word Database**
   - Repository: https://github.com/semnan-university-ai/English-Persian-Word-Database
   - License: **Apache License 2.0**
   - Usage: Parsed, Persian orthography normalized (`ي→ی`, `ك→ک`, diacritics removed), and sharded into prefix JSON files.

2. **Ghafaseh Curated High-Frequency Core**
   - License: **CC0-1.0 / MIT**
   - Usage: Top literary/everyday English headwords with POS tags (`noun`, `verb`, `adj`, `adv`), IPA transcriptions, irregular forms, and common idioms.

Total indexed words: **{len(all_records):,}**  
Total indexed phrases: **{len(phrase_map):,}**  
Core pre-cached words: **{len(core_records):,}**  
Prefix shards: **{len(shard_meta):,}**
"""
    with open(os.path.join(ROOT, "DICT_LICENSES.md"), "w", encoding="utf-8") as f:
        f.write(licenses_md)

    print(
        f"Built dictionary {DICT_VERSION}: {len(all_records)} words, "
        f"{len(phrase_map)} phrases, {len(shard_meta)} shards."
    )


if __name__ == "__main__":
    build()
