/* ============================================================================
 * RAGAI OFFLINE ASTRO & NUMEROLOGY ENGINE (100% Standalone Offline)
 * - Uses verified Lahiri Sidereal astronomy from libs/apps-engine.js
 * - Complete Chaldean Numerology + Compound Numbers + Auto Spelling Tweaks
 * - Lo Shu Grid (3x3 Vedic/Numeric Chart + 8 Planes + Missing Number Remedies)
 * - Complete Traditional Tamil 10 Porutham + Nadi + Sevvai/Rahu-Ketu Dosham + Dasa Sandhi
 * ============================================================================ */
(function (global) {
  'use strict';

  // ---------------- 12 RASIS (SOUTH INDIAN / TAMIL) ----------------
  const RASIS = [
    { idx: 0,  ta: 'மேஷம்',      en: 'Mesham (Aries)',        lord: 'Mars',    lordTa: 'செவ்வாய்', vasiya: [4, 7] },
    { idx: 1,  ta: 'ரிஷபம்',     en: 'Rishabam (Taurus)',     lord: 'Venus',   lordTa: 'சுக்கிரன்', vasiya: [3, 6] },
    { idx: 2,  ta: 'மிதுனம்',    en: 'Mithunam (Gemini)',     lord: 'Mercury', lordTa: 'புதன்',     vasiya: [5] },
    { idx: 3,  ta: 'கடகம்',      en: 'Kadagam (Cancer)',      lord: 'Moon',    lordTa: 'சந்திரன்',  vasiya: [7, 8] },
    { idx: 4,  ta: 'சிம்மம்',    en: 'Simmam (Leo)',          lord: 'Sun',     lordTa: 'சூரியன்',   vasiya: [6] },
    { idx: 5,  ta: 'கன்னி',      en: 'Kanni (Virgo)',         lord: 'Mercury', lordTa: 'புதன்',     vasiya: [1, 11] },
    { idx: 6,  ta: 'துலாம்',     en: 'Thulam (Libra)',        lord: 'Venus',   lordTa: 'சுக்கிரன்', vasiya: [5, 9] },
    { idx: 7,  ta: 'விருச்சிகம்', en: 'Viruchigam (Scorpio)', lord: 'Mars',    lordTa: 'செவ்வாய்', vasiya: [3] },
    { idx: 8,  ta: 'தனுசு',      en: 'Dhanusu (Sagittarius)', lord: 'Jupiter', lordTa: 'குரு',      vasiya: [11] },
    { idx: 9,  ta: 'மகரம்',      en: 'Magaram (Capricorn)',   lord: 'Saturn',  lordTa: 'சனி',       vasiya: [0, 10] },
    { idx: 10, ta: 'கும்பம்',    en: 'Kumbam (Aquarius)',     lord: 'Saturn',  lordTa: 'சனி',       vasiya: [0] },
    { idx: 11, ta: 'மீனம்',      en: 'Meenam (Pisces)',       lord: 'Jupiter', lordTa: 'குரு',      vasiya: [9] }
  ];

  // Natural Planetary Friendship (Naisargika Maitri)
  const PLANET_FRIENDS = {
    Sun:     { f: ['Moon', 'Mars', 'Jupiter'], n: ['Mercury'], e: ['Venus', 'Saturn'] },
    Moon:    { f: ['Sun', 'Mercury'], n: ['Mars', 'Jupiter', 'Venus', 'Saturn'], e: [] },
    Mars:    { f: ['Sun', 'Moon', 'Jupiter'], n: ['Venus', 'Saturn'], e: ['Mercury'] },
    Mercury: { f: ['Sun', 'Venus'], n: ['Mars', 'Jupiter', 'Saturn'], e: ['Moon'] },
    Jupiter: { f: ['Sun', 'Moon', 'Mars'], n: ['Saturn'], e: ['Mercury', 'Venus'] },
    Venus:   { f: ['Mercury', 'Saturn'], n: ['Mars', 'Jupiter'], e: ['Sun', 'Moon'] },
    Saturn:  { f: ['Mercury', 'Venus'], n: ['Jupiter'], e: ['Sun', 'Moon', 'Mars'] }
  };

  // ---------------- 27 NAKSHATRAS (EXACT TAMIL SYLLABLES, GANA, YONI, RAJJU, NADI) ----------------
  // rajju: 0=Pada(பாத), 1=Kati(தொடை), 2=Udara(வயிறு), 3=Kanta(கழுத்து), 4=Siro(சிரசு)
  // nadi:  0=Aadi(ஆதி/வாத), 1=Madhya(மத்திய/பித்த), 2=Antya(அந்திய/கப)
  // gana:  0=Deva(தேவ), 1=Manusha(மனுஷ), 2=Rakshasa(ராட்சச)
  const NAKSHATRAS = [
    { idx: 0,  ta: 'அஸ்வினி',       en: 'Ashwini',         rasiPadas: [0,0,0,0], padasTa: ['சு','சே','சோ','லா'], padasEn: ['Chu/Su','Che/Se','Cho/So','La'], prefixes: [['chu','su','ch','s'],['che','se','ch','s'],['cho','so','ch','s'],['la','l']], gana: 0, yoni: 'Horse',    ySex: 'M', rajju: 0, rajjuDir: 'A', nadi: 0 },
    { idx: 1,  ta: 'பரணி',          en: 'Bharani',         rasiPadas: [0,0,0,0], padasTa: ['லீ','லு','லே','லோ'], padasEn: ['Li/Lee','Lu','Le','Lo'],         prefixes: [['li','lee','l'],['lu','l'],['le','l'],['lo','l']], gana: 1, yoni: 'Elephant', ySex: 'M', rajju: 1, rajjuDir: 'A', nadi: 1 },
    { idx: 2,  ta: 'கார்த்திகை',     en: 'Krittika',        rasiPadas: [0,1,1,1], padasTa: ['அ','இ','உ','ஏ'],      padasEn: ['A','I/E','U','E/Ae'],            prefixes: [['a','aa'],['i','ee','e'],['u','oo'],['e','ae']], gana: 2, yoni: 'Sheep',    ySex: 'F', rajju: 2, rajjuDir: 'A', nadi: 2 },
    { idx: 3,  ta: 'ரோகிணி',        en: 'Rohini',          rasiPadas: [1,1,1,1], padasTa: ['ஓ','வா','வி','வு'],   padasEn: ['O','Va/Ba','Vi/Bi','Vu/Bu'],     prefixes: [['o','om'],['va','wa','ba'],['vi','wi','bi'],['vu','wu','bu','v']], gana: 1, yoni: 'Serpent',  ySex: 'M', rajju: 3, rajjuDir: 'A', nadi: 2 },
    { idx: 4,  ta: 'மிருகசீரிஷம்',  en: 'Mrigasira',       rasiPadas: [1,1,2,2], padasTa: ['வே','வோ','கா','கி'],  padasEn: ['Ve/Be','Vo/Bo','Ka','Ki'],       prefixes: [['ve','we','be'],['vo','wo','bo'],['ka','k'],['ki','kee','k']], gana: 0, yoni: 'Serpent',  ySex: 'F', rajju: 4, rajjuDir: 'M', nadi: 1 },
    { idx: 5,  ta: 'திருவாதிரை',    en: 'Thiruvathirai',   rasiPadas: [2,2,2,2], padasTa: ['கு','க','ங','ச'],     padasEn: ['Ku','Kha/Gha','Nga','Chha/Sa'],  prefixes: [['ku','k'],['ka','ga','k'],['na','ga','k'],['cha','sa','ch','s']], gana: 1, yoni: 'Dog',      ySex: 'F', rajju: 3, rajjuDir: 'D', nadi: 0 },
    { idx: 6,  ta: 'புனர்பூசம்',    en: 'Punarpoosam',     rasiPadas: [2,2,2,3], padasTa: ['கே','கோ','ஹா','ஹி'],  padasEn: ['Ke','Ko','Ha','Hi'],             prefixes: [['ke','k'],['ko','k'],['ha','h'],['hi','hee','h']], gana: 0, yoni: 'Cat',      ySex: 'F', rajju: 2, rajjuDir: 'D', nadi: 0 },
    { idx: 7,  ta: 'பூசம்',         en: 'Poosam',          rasiPadas: [3,3,3,3], padasTa: ['ஹு','ஹே','ஹோ','டா'],  padasEn: ['Hu','He','Ho','Da/Ta'],          prefixes: [['hu','h'],['he','h'],['ho','h'],['da','ta','d']], gana: 0, yoni: 'Sheep',    ySex: 'M', rajju: 1, rajjuDir: 'D', nadi: 1 },
    { idx: 8,  ta: 'ஆயில்யம்',      en: 'Ayilyam',         rasiPadas: [3,3,3,3], padasTa: ['டி','டு','டே','டோ'],  padasEn: ['Di/Ti','Du/Tu','De/Te','Do/To'], prefixes: [['di','dee','d','ti'],['du','d','tu'],['de','d','te'],['do','d','to']], gana: 2, yoni: 'Cat',      ySex: 'M', rajju: 0, rajjuDir: 'D', nadi: 2 },
    { idx: 9,  ta: 'மகம்',          en: 'Magam',           rasiPadas: [4,4,4,4], padasTa: ['மா','மீ','மு','மே'],  padasEn: ['Ma','Mi/Mee','Mu','Me'],         prefixes: [['ma','m'],['mi','mee','m'],['mu','m'],['me','m']], gana: 2, yoni: 'Rat',      ySex: 'M', rajju: 0, rajjuDir: 'A', nadi: 2 },
    { idx: 10, ta: 'பூரம்',         en: 'Pooram',          rasiPadas: [4,4,4,4], padasTa: ['மோ','டா','டி','டு'],  padasEn: ['Mo','Ta/Da','Ti/Di','Tu/Du'],    prefixes: [['mo','m'],['ta','da','t'],['ti','di','t'],['tu','du','t']], gana: 1, yoni: 'Rat',      ySex: 'F', rajju: 1, rajjuDir: 'A', nadi: 1 },
    { idx: 11, ta: 'உத்திரம்',      en: 'Uthiram',         rasiPadas: [4,5,5,5], padasTa: ['டே','டோ','பா','பி'],  padasEn: ['Te/De','To/Do','Pa','Pi'],       prefixes: [['te','de','t'],['to','do','t'],['pa','p'],['pi','pee','p']], gana: 1, yoni: 'Cow',      ySex: 'M', rajju: 2, rajjuDir: 'A', nadi: 0 },
    { idx: 12, ta: 'அஸ்தம்',        en: 'Hastham',         rasiPadas: [5,5,5,5], padasTa: ['பூ','ஷ','ண','ட'],     padasEn: ['Pu/Poo','Sha/Sa','Na','Tha/Da'], prefixes: [['pu','poo','p'],['sha','sa','sh','s'],['na','n'],['tha','da','t']], gana: 0, yoni: 'Buffalo',  ySex: 'F', rajju: 3, rajjuDir: 'A', nadi: 0 },
    { idx: 13, ta: 'சித்திரை',      en: 'Chithirai',       rasiPadas: [5,5,6,6], padasTa: ['பே','போ','ரா','ரி'],  padasEn: ['Pe','Po','Ra','Ri'],             prefixes: [['pe','p'],['po','p'],['ra','r'],['ri','ree','r']], gana: 2, yoni: 'Tiger',    ySex: 'F', rajju: 4, rajjuDir: 'M', nadi: 1 },
    { idx: 14, ta: 'சுவாதி',        en: 'Swathi',          rasiPadas: [6,6,6,6], padasTa: ['ரு','ரே','ரோ','தா'],  padasEn: ['Ru','Re','Ro','Ta/Tha'],         prefixes: [['ru','r'],['re','r'],['ro','r'],['ta','tha','t']], gana: 0, yoni: 'Buffalo',  ySex: 'M', rajju: 3, rajjuDir: 'D', nadi: 2 },
    { idx: 15, ta: 'விசாகம்',       en: 'Visakam',         rasiPadas: [6,6,6,7], padasTa: ['தி','து','தே','தோ'],  padasEn: ['Ti/Thi','Tu/Thu','Te/The','To'], prefixes: [['ti','thi','di','t'],['tu','thu','t'],['te','the','t'],['to','tho','t']], gana: 2, yoni: 'Tiger',    ySex: 'M', rajju: 2, rajjuDir: 'D', nadi: 2 },
    { idx: 16, ta: 'அனுஷம்',        en: 'Anusham',         rasiPadas: [7,7,7,7], padasTa: ['நா','நி','நு','நே'],  padasEn: ['Na','Ni/Nee','Nu','Ne'],         prefixes: [['na','n'],['ni','nee','n'],['nu','n'],['ne','n']], gana: 0, yoni: 'Deer',     ySex: 'F', rajju: 1, rajjuDir: 'D', nadi: 1 },
    { idx: 17, ta: 'கேட்டை',        en: 'Kettai',          rasiPadas: [7,7,7,7], padasTa: ['நோ','யா','யி','யு'],  padasEn: ['No','Ya','Yi','Yu'],             prefixes: [['no','n'],['ya','y'],['yi','y'],['yu','y']], gana: 2, yoni: 'Deer',     ySex: 'M', rajju: 0, rajjuDir: 'D', nadi: 0 },
    { idx: 18, ta: 'மூலம்',         en: 'Moolam',          rasiPadas: [8,8,8,8], padasTa: ['யே','யோ','பா','பி'],  padasEn: ['Ye','Yo','Bha/Ba/Pa','Bhi/Bi'],  prefixes: [['ye','y'],['yo','y'],['bha','ba','pa','b'],['bhi','bi','pi','b']], gana: 2, yoni: 'Dog',      ySex: 'M', rajju: 0, rajjuDir: 'A', nadi: 0 },
    { idx: 19, ta: 'பூராடம்',       en: 'Pooradam',        rasiPadas: [8,8,8,8], padasTa: ['பூ','தா','பா','டா'],  padasEn: ['Bhu/Bu/Pu','Dha/Da','Pha/Pa','Dha'], prefixes: [['bhu','bu','pu','b'],['dha','da','d'],['pha','pa','fa','p'],['dha','da','ta']], gana: 1, yoni: 'Monkey',   ySex: 'M', rajju: 1, rajjuDir: 'A', nadi: 1 },
    { idx: 20, ta: 'உத்திராடம்',    en: 'Uthiradam',       rasiPadas: [8,9,9,9], padasTa: ['பே','போ','ஜா','ஜி'],  padasEn: ['Be/Bhe','Bo/Bho','Ja','Ji'],     prefixes: [['be','bhe','pe','b'],['bo','bho','po','b'],['ja','j'],['ji','jee','j']], gana: 1, yoni: 'Mongoose', ySex: 'M', rajju: 2, rajjuDir: 'A', nadi: 2 },
    { idx: 21, ta: 'திருவோணம்',     en: 'Thiruvonam',      rasiPadas: [9,9,9,9], padasTa: ['கி','கு','கே','கோ'],  padasEn: ['Khi/Ki/Ju','Khu/Ku/Je','Khe/Ke/Jo','Kho/Ko'], prefixes: [['ki','khi','ju','k'],['ku','khu','je','k'],['ke','khe','jo','k'],['ko','kho','k']], gana: 0, yoni: 'Monkey',   ySex: 'F', rajju: 3, rajjuDir: 'A', nadi: 2 },
    { idx: 22, ta: 'அவிட்டம்',      en: 'Avittam',         rasiPadas: [9,9,10,10], padasTa: ['கா','கி','கு','கே'], padasEn: ['Ga/Ka','Gi/Ki','Gu/Ku','Ge/Ke'], prefixes: [['ga','ka','g'],['gi','ki','g'],['gu','ku','g'],['ge','ke','g']], gana: 2, yoni: 'Lion',     ySex: 'F', rajju: 4, rajjuDir: 'M', nadi: 1 },
    { idx: 23, ta: 'சதயம்',         en: 'Sathayam',        rasiPadas: [10,10,10,10], padasTa: ['கோ','சா','சி','சு'], padasEn: ['Go/Ko','Sa','Si/Sri','Su'],    prefixes: [['go','ko','g'],['sa','s'],['si','sri','shri','s'],['su','s']], gana: 2, yoni: 'Horse',    ySex: 'F', rajju: 3, rajjuDir: 'D', nadi: 0 },
    { idx: 24, ta: 'பூரட்டாதி',     en: 'Poorattathi',     rasiPadas: [10,10,10,11], padasTa: ['சே','சோ','தா','தி'], padasEn: ['Se','So','Da/Tha','Di/Thi'],   prefixes: [['se','s'],['so','s'],['da','dha','tha','d'],['di','dee','thi','d']], gana: 1, yoni: 'Lion',     ySex: 'M', rajju: 2, rajjuDir: 'D', nadi: 0 },
    { idx: 25, ta: 'உத்திரட்டாதி',  en: 'Uthirattathi',    rasiPadas: [11,11,11,11], padasTa: ['து','ஷ','ஞ','தா'],   padasEn: ['Du/Thu','Tha/Sha','Jha/Gna','Da/Ta'], prefixes: [['du','thu','d'],['tha','sha','sa','t'],['ja','gna','na','j'],['da','ta','d']], gana: 1, yoni: 'Cow',      ySex: 'F', rajju: 1, rajjuDir: 'D', nadi: 1 },
    { idx: 26, ta: 'ரேவதி',         en: 'Revathi',         rasiPadas: [11,11,11,11], padasTa: ['தே','தோ','ச','சி'],  padasEn: ['De/The','Do/Tho','Cha/Sa','Chi/Si'], prefixes: [['de','the','d'],['do','tho','d'],['cha','sa','ch','s'],['chi','si','ch','s']], gana: 0, yoni: 'Elephant', ySex: 'F', rajju: 0, rajjuDir: 'D', nadi: 2 }
  ];

  // ---------------- CHALDEAN NUMEROLOGY ----------------
  const CHALDEAN_MAP = {
    A:1, I:1, J:1, Q:1, Y:1,
    B:2, K:2, R:2,
    C:3, G:3, L:3, S:3,
    D:4, M:4, T:4,
    E:5, H:5, N:5, X:5,
    U:6, V:6, W:6,
    O:7, Z:7,
    F:8, P:8
  };

  const NUMBER_PROFILES = {
    1: {
      planetEn: 'Sun', planetTa: 'சூரியன்',
      friends: [1, 2, 3, 5, 9], neutral: [4, 7], enemies: [6, 8],
      luckyDays: 'ஞாயிறு, திங்கள் (Sun, Mon)',
      luckyColors: 'தங்கம், மஞ்சள், ஆரஞ்சு (Gold, Yellow, Orange)',
      luckyGem: 'மாணிக்கம் (Ruby)',
      luckyCompounds: [10, 19, 28, 37, 46, 55, 64, 14, 15, 21, 23, 24, 32, 33, 41, 42, 45, 50, 51],
      traitTa: 'தலைமைப் பண்பு, தன்னம்பிக்கை, சுய முயற்சியால் வெற்றி.',
      traitEn: 'Natural leader, confident, independent, strong willpower.'
    },
    2: {
      planetEn: 'Moon', planetTa: 'சந்திரன்',
      friends: [1, 2, 3, 5, 7], neutral: [4, 6], enemies: [8, 9],
      luckyDays: 'திங்கள், ஞாயிறு (Mon, Sun)',
      luckyColors: 'வெள்ளை, கிரீம், இளம் பச்சை (White, Cream, Light Green)',
      luckyGem: 'முத்து (Pearl)',
      luckyCompounds: [11, 20, 29, 38, 14, 15, 19, 21, 23, 24, 32, 33, 37, 41, 42, 46, 50, 51],
      traitTa: 'மென்மையான குணம், கற்பனைத் திறன், கலை ஆர்வம், அமைதி.',
      traitEn: 'Creative, gentle, intuitive, artistic and diplomatic.'
    },
    3: {
      planetEn: 'Jupiter', planetTa: 'குரு (வியாழன்)',
      friends: [1, 2, 3, 5, 6, 9], neutral: [4, 7], enemies: [8],
      luckyDays: 'வியாழன், செவ்வாய் (Thu, Tue)',
      luckyColors: 'மஞ்சள், ஊதா, இளம் சிவப்பு (Yellow, Violet, Pink)',
      luckyGem: 'புஷ்பராகம் (Yellow Sapphire)',
      luckyCompounds: [12, 21, 30, 39, 48, 15, 19, 23, 24, 27, 32, 33, 37, 41, 42, 45, 46, 51],
      traitTa: 'அறிவு, கல்வி, ஒழுக்கம், உயர்ந்த பதவி & மதிப்பு.',
      traitEn: 'Wise, disciplined, prosperous, respected in education & leadership.'
    },
    4: {
      planetEn: 'Rahu (Uranus)', planetTa: 'ராகு',
      friends: [1, 5, 6, 7], neutral: [2, 3], enemies: [4, 8, 9],
      luckyDays: 'புதன், வெள்ளி, ஞாயிறு (Wed, Fri, Sun)',
      luckyColors: 'இளம் நீலம், சாம்பல், வெள்ளை (Light Blue, Grey, White)',
      luckyGem: 'கோமேதகம் (Hessonite)',
      luckyCompounds: [14, 15, 19, 23, 24, 32, 33, 37, 41, 42, 46, 50, 51, 55, 60],
      traitTa: 'புதிய சிந்தனை, தொழில்நுட்ப அறிவு, கடின உழைப்பு.',
      traitEn: 'Innovative thinker, practical, hardworking, original & modern.'
    },
    5: {
      planetEn: 'Mercury', planetTa: 'புதன்',
      friends: [1, 2, 3, 5, 6], neutral: [4, 7, 8, 9], enemies: [],
      luckyDays: 'புதன், வெள்ளி (Wed, Fri)',
      luckyColors: 'பச்சை, வெள்ளை, இளம் சாம்பல் (Green, White, Light Grey)',
      luckyGem: 'மரகதம் (Emerald)',
      luckyCompounds: [14, 23, 32, 41, 50, 59, 15, 19, 21, 24, 33, 37, 42, 46, 51],
      traitTa: 'புத்திசாலித்தனம், வியாபார வெற்றி, பேச்சுத் திறமை, சுறுசுறுப்பு.',
      traitEn: 'Sharp mind, business success, fast learner, adaptable & persuasive.'
    },
    6: {
      planetEn: 'Venus', planetTa: 'சுக்கிரன்',
      friends: [1, 3, 4, 5, 6, 9], neutral: [7, 8], enemies: [2],
      luckyDays: 'வெள்ளி, புதன் (Fri, Wed)',
      luckyColors: 'வெள்ளை, இளம் நீலம், இளம் சிவப்பு (White, Sky Blue, Pink)',
      luckyGem: 'வைரம் (Diamond / White Zircon)',
      luckyCompounds: [15, 24, 33, 42, 51, 60, 69, 14, 19, 21, 23, 32, 37, 41, 45, 46, 50],
      traitTa: 'வசதி, அழகு, குடும்பப் பாசம், செல்வ வளம், கலைத் திறன்.',
      traitEn: 'Charming, family-oriented, prosperous, drawn to beauty & luxury.'
    },
    7: {
      planetEn: 'Ketu (Neptune)', planetTa: 'கேது',
      friends: [1, 2, 5, 6], neutral: [3, 4, 7], enemies: [8, 9],
      luckyDays: 'திங்கள், ஞாயிறு, புதன் (Mon, Sun, Wed)',
      luckyColors: 'இளம் பச்சை, வெள்ளை, இளம் மஞ்சள் (Light Green, White, Cream)',
      luckyGem: 'வைடூரியம் (Cat\'s Eye)',
      luckyCompounds: [14, 15, 19, 21, 23, 24, 25, 32, 33, 37, 41, 42, 46, 50, 51],
      traitTa: 'ஆன்மீக உணர்வு, ஆராய்ச்சித் திறன், நுண்ணறிவு.',
      traitEn: 'Spiritual, analytical, philosophical, strong intuition & research mind.'
    },
    8: {
      planetEn: 'Saturn', planetTa: 'சனி',
      friends: [1, 3, 5, 6], neutral: [4, 7], enemies: [2, 8, 9],
      luckyDays: 'சனி, புதன், வெள்ளி (Sat, Wed, Fri)',
      luckyColors: 'அடர் நீலம், பச்சை, வெள்ளை (Dark Blue, Green, White)',
      luckyGem: 'நீலக்கல் (Blue Sapphire — only after astro check)',
      luckyCompounds: [14, 15, 19, 21, 23, 24, 32, 33, 37, 41, 42, 46, 50, 51, 55, 60],
      traitTa: 'பொறுமை, விடாமுயற்சி, பெரிய சாதனைகள், நீதி உணர்வு.',
      traitEn: 'Patient, persistent, disciplined, builds lasting wealth & authority.'
    },
    9: {
      planetEn: 'Mars', planetTa: 'செவ்வாய்',
      friends: [1, 3, 5, 6, 9], neutral: [2], enemies: [4, 7, 8],
      luckyDays: 'செவ்வாய், வியாழன், ஞாயிறு (Tue, Thu, Sun)',
      luckyColors: 'சிவப்பு, பவள நிறம், மஞ்சள் (Red, Coral, Yellow)',
      luckyGem: 'பவளம் (Red Coral)',
      luckyCompounds: [18, 27, 36, 45, 54, 15, 19, 21, 23, 24, 32, 33, 37, 41, 42, 46, 51],
      traitTa: 'தைரியம், வீரம், சேவை மனப்பான்மை, நிர்வாகத் திறன்.',
      traitEn: 'Courageous, energetic, protective, bold achiever & humanitarian.'
    }
  };

  // Authentic Chaldean Compound Meanings (Universal Best / Good / Neutral / Avoid)
  const COMPOUND_QUALITY = {
    // 1-digit
    1:'good', 2:'neutral', 3:'good', 4:'neutral', 5:'excellent', 6:'excellent', 7:'neutral', 8:'avoid', 9:'good',
    // 10..29
    10:'good', 11:'neutral', 12:'neutral', 13:'avoid', 14:'excellent', 15:'excellent', 16:'avoid', 17:'good', 18:'avoid', 19:'excellent',
    20:'neutral', 21:'excellent', 22:'avoid', 23:'excellent', 24:'excellent', 25:'good', 26:'avoid', 27:'excellent', 28:'avoid', 29:'avoid',
    // 30..49
    30:'good', 31:'neutral', 32:'excellent', 33:'excellent', 34:'neutral', 35:'avoid', 36:'good', 37:'excellent', 38:'avoid', 39:'good',
    40:'neutral', 41:'excellent', 42:'excellent', 43:'avoid', 44:'avoid', 45:'excellent', 46:'excellent', 47:'neutral', 48:'avoid', 49:'neutral',
    // 50..69
    50:'excellent', 51:'excellent', 52:'neutral', 53:'neutral', 54:'good', 55:'excellent', 56:'neutral', 57:'good', 58:'avoid', 59:'excellent',
    60:'excellent', 61:'neutral', 62:'neutral', 63:'good', 64:'excellent', 65:'excellent', 66:'good', 67:'neutral', 68:'avoid', 69:'excellent',
    // 70..99
    70:'neutral', 71:'neutral', 72:'good', 73:'good', 74:'neutral', 75:'good', 76:'neutral', 77:'good', 78:'good', 79:'neutral',
    80:'avoid', 81:'good', 82:'neutral', 83:'good', 84:'neutral', 85:'good', 86:'neutral', 87:'good', 88:'avoid', 89:'good',
    90:'good', 91:'good', 92:'neutral', 93:'good', 94:'neutral', 95:'good', 96:'good', 97:'neutral', 98:'avoid', 99:'good'
  };

  const COMPOUND_NOTES = {
    14: { ta: 'வியாபாரம், பேச்சுத் திறமை, சுறுசுறுப்பு & புகழ் தரும் அதிர்ஷ்ட எண்.', en: 'Luck in business, travel, sharp communication & popularity.' },
    15: { ta: 'மிக உயர்ந்த செல்வம், வசீகரம், கலை & குடும்ப மகிழ்ச்சி தரும் எண்.', en: 'Highly fortunate — wealth, magnetic charm, harmony & success.' },
    19: { ta: 'சூரிய பலம்! மிக உயர்ந்த தலைமைப் பதவி, மரியாதை & வெற்றி தரும் எண்.', en: 'Prince of Heaven — supreme leadership, honour, triumph & joy.' },
    21: { ta: 'உலகளாவிய வெற்றி, முன்னேற்றம் & உயர்ந்த அந்தஸ்து தரும் எண்.', en: 'Crown of the Magi — advancement, honour & crowning success.' },
    23: { ta: 'ராஜ யோக எண்! எடுத்த காரியம் அனைத்திலும் அரசு & பெரியோர் ஆதரவு.', en: 'Royal Star of the Lion — protection, high authority & success.' },
    24: { ta: 'செல்வம், அன்பு, குடும்ப வளம் & பலரின் ஆதரவு தரும் உத்தம எண்.', en: 'Fortunate number of love, wealth, assistance from influential people.' },
    27: { ta: 'அதிகாரம், தைரியம் & தன்னம்பிக்கையால் உயர்ந்த பதவி தரும் எண்.', en: 'The Sceptre — command, courage & rewards through intellect.' },
    32: { ta: 'புகழ், கூட்டணி வெற்றி & மக்கள் செல்வாக்கு தரும் அதிர்ஷ்ட எண்.', en: 'Magical charm, public goodwill, business & career expansion.' },
    33: { ta: 'குரு + சுக்கிர பலம்! செல்வம், புகழ் & ஆன்மீக உயர்வு தரும் எண்.', en: 'Highly blessed — abundance, creativity, goodwill & prosperity.' },
    37: { ta: 'நட்பு, காதல், தொழில் கூட்டணி & புகழ் தரும் மிக நல்ல எண்.', en: 'Excellent harmony, strong partnerships, fame & material growth.' },
    41: { ta: 'தனித்திறமை, புகழ் & அனைத்துத் துறைகளிலும் வெற்றி தரும் எண்.', en: 'Brilliant success, leadership & recognition across fields.' },
    42: { ta: 'சுக்கிர பலம்! வசதி, வீடு, வாகனம் & மகிழ்ச்சி தரும் எண்.', en: 'Prosperity, comfort, artistic success & supportive relationships.' },
    45: { ta: 'கடின உழைப்பால் பெரிய சொத்து, பதவி & செல்வம் தரும் எண்.', en: 'Steady rise to power, wealth, justice & lasting achievement.' },
    46: { ta: 'செல்வ செழிப்பு, புகழ் & உயர்ந்த வாழ்க்கைத் தரம் தரும் எண்.', en: 'Abundance, fame, leadership & strong financial prosperity.' },
    50: { ta: 'தொழில் வளர்ச்சி, பயண யோகம் & புத்திசாலித்தன வெற்றி தரும் எண்.', en: 'Smart business expansion, eloquence & dynamic prosperity.' },
    51: { ta: 'பதவி, அதிகாரம், தைரியம் & வெற்றிக் கொடி நாட்டும் எண்.', en: 'Warrior energy — swift rise to leadership, authority & victory.' },
    16: { ta: 'எதிர்பாராத தடைகள் வரலாம் — எழுத்து மாற்றம் செய்வது நல்லது.', en: 'Sudden ups & downs possible — better to tweak spelling.' },
    18: { ta: 'மன அழுத்தம் / சவால்கள் அதிகம் — வேறு எண் தேர்வு செய்வது சிறப்பு.', en: 'High struggle & conflict — recommended to pick a luckier number.' },
    22: { ta: 'தாமதம் & ஏமாற்றம் ஏற்படலாம் — வேறு அதிர்ஷ்ட எண் சிறந்தது.', en: 'Delays or illusions possible — choose a stronger lucky total.' },
    26: { ta: 'தொழில் / கூட்டணியில் எச்சரிக்கை தேவை — தவிர்ப்பது நல்லது.', en: 'Caution in partnerships & finances — better to avoid.' },
    28: { ta: 'முயற்சிக்குப் பின் தடை வரலாம் — வேறு எண் தேர்ந்தெடுப்பது சிறப்பு.', en: 'Repeated restarts possible — better to shift to 19, 23, 24 or 32.' },
    29: { ta: 'நம்பிக்கைத் துரோகம் / மன சஞ்சலம் வரலாம் — தவிர்ப்பது நல்லது.', en: 'Uncertainties & tests of trust — better to avoid.' },
    35: { ta: 'பண விஷயத்தில் கவனம் தேவை — தவிர்ப்பது நல்லது.', en: 'Financial fluctuations possible — better to adjust spelling.' },
    38: { ta: 'தாமதம் & போராட்டம் அதிகம் — தவிர்ப்பது நல்லது.', en: 'Heavy obstacles & delays — choose a smoother lucky number.' },
    43: { ta: 'எதிர்பாராத மாற்றங்கள் — தவிர்ப்பது நல்லது.', en: 'Unpredictable turns — better to adjust to 41, 42, 45 or 46.' },
    44: { ta: 'சனி/ராகு ஆதிக்கம் — பெயருக்குத் தவிர்ப்பது நல்லது.', en: 'Heavy karmic burden — better to avoid for personal/business names.' },
    48: { ta: 'சவால்கள் அதிகம் — 45, 46, 50 அல்லது 51 சிறந்தது.', en: 'Strenuous path — better to adjust to 45, 46, 50 or 51.' }
  };

  function reduceToSingle(n) {
    let v = Math.abs(Math.floor(Number(n) || 0));
    while (v > 9) {
      let s = 0;
      while (v > 0) { s += v % 10; v = Math.floor(v / 10); }
      v = s;
    }
    return v;
  }

  function parseDobParts(dobStr) {
    const s = String(dobStr || '').trim();
    let d = 1, m = 1, y = 2025;
    if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(s)) {
      const p = s.split('-').map(Number);
      y = p[0]; m = p[1]; d = p[2];
    } else if (/^\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{4}$/.test(s)) {
      const p = s.split(/[\/\-\.]/).map(Number);
      d = p[0]; m = p[1]; y = p[2];
    }
    return { day: d, month: m, year: y };
  }

  function calculateChaldeanValue(rawText) {
    const clean = String(rawText || '').toUpperCase();
    const breakdown = [];
    let total = 0;
    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      if (CHALDEAN_MAP[ch]) {
        const val = CHALDEAN_MAP[ch];
        breakdown.push({ ch, val });
        total += val;
      } else if (ch >= '0' && ch <= '9') {
        const val = Number(ch);
        breakdown.push({ ch, val });
        total += val;
      }
    }
    const single = reduceToSingle(total);
    const quality = COMPOUND_QUALITY[total] || (total > 99 ? COMPOUND_QUALITY[reduceToSingle(total)] : 'neutral');
    return { raw: rawText, total, single, quality, breakdown };
  }

  function getCompatibleNumbersForDob(dobStr) {
    const { day, month, year } = parseDobParts(dobStr);
    const birthNum = reduceToSingle(day);
    const fullSum = String(day).padStart(2, '0') + String(month).padStart(2, '0') + String(year);
    let ds = 0;
    for (const c of fullSum) ds += Number(c);
    const destinyNum = reduceToSingle(ds);

    const bp = NUMBER_PROFILES[birthNum] || NUMBER_PROFILES[1];
    const dp = NUMBER_PROFILES[destinyNum] || NUMBER_PROFILES[1];

    // Best single digits: friendly to BOTH Birth & Destiny (not enemy to either!), avoiding 4 & 8 as primary targets unless strong match
    const bestSingles = [];
    const goodSingles = [];
    const avoidSingles = [];
    for (let n = 1; n <= 9; n++) {
      const bIsEnemy = bp.enemies.includes(n);
      const dIsEnemy = dp.enemies.includes(n);
      const bIsFriend = bp.friends.includes(n);
      const dIsFriend = dp.friends.includes(n);
      if (bIsEnemy || dIsEnemy || n === 8) {
        avoidSingles.push(n);
      } else if (bIsFriend && dIsFriend && n !== 4) {
        bestSingles.push(n);
      } else if (bIsFriend || dIsFriend) {
        goodSingles.push(n);
      }
    }
    if (!bestSingles.length) bestSingles.push(5, 6, 1);

    // Build top Lucky Compound Numbers (14..69) whose single digit is in bestSingles/goodSingles AND compound itself is 'excellent' or 'good'
    const luckyCompounds = [];
    for (let c = 14; c <= 69; c++) {
      const q = COMPOUND_QUALITY[c];
      const s = reduceToSingle(c);
      if (q === 'excellent' && (bestSingles.includes(s) || goodSingles.includes(s))) {
        luckyCompounds.push(c);
      }
    }
    const avoidCompounds = [13, 16, 18, 22, 26, 28, 29, 35, 38, 43, 44, 48, 58, 68];

    return {
      day, month, year,
      birthNum,
      destinyNum,
      birthProfile: bp,
      destinyProfile: dp,
      bestSingles,
      goodSingles,
      avoidSingles,
      luckyCompounds,
      avoidCompounds
    };
  }

  function evaluateNameForDob(nameStr, dobInfo) {
    const ch = calculateChaldeanValue(nameStr);
    if (!ch.total) {
      return { ...ch, score: 0, tier: 'empty', verdictTa: 'பெயர் உள்ளிடவும்', verdictEn: 'Enter a name', noteTa: '', noteEn: '' };
    }
    const s = ch.single;
    const c = ch.total;
    const cq = ch.quality;
    const isBestSingle = dobInfo.bestSingles.includes(s);
    const isGoodSingle = dobInfo.goodSingles.includes(s);
    const isAvoidSingle = dobInfo.avoidSingles.includes(s);

    let tier = 'neutral';
    let score = 60;
    let verdictTa = 'சாதாரணம் (Neutral)';
    let verdictEn = 'Neutral Match';

    if (cq === 'avoid' || isAvoidSingle) {
      tier = 'avoid';
      score = cq === 'avoid' && isAvoidSingle ? 25 : 40;
      verdictTa = '⚠️ தவிர்க்கவும் (Avoid — எழுத்து மாற்றம் சிறந்தது)';
      verdictEn = 'Avoid — Try Spelling Tweak';
    } else if (cq === 'excellent' && isBestSingle) {
      tier = 'excellent';
      score = 98;
      verdictTa = '⭐ மிக உத்தமம் (Highly Lucky!)';
      verdictEn = 'Excellent / Highly Lucky!';
    } else if ((cq === 'excellent' && isGoodSingle) || (cq === 'good' && isBestSingle)) {
      tier = 'good';
      score = 84;
      verdictTa = '✅ நல்ல பொருத்தம் (Good Lucky Match)';
      verdictEn = 'Good Lucky Match';
    } else {
      tier = 'neutral';
      score = 62;
      verdictTa = '🟡 மத்திமம் (Average / Neutral)';
      verdictEn = 'Average / Neutral';
    }

    const cn = COMPOUND_NOTES[c] || {
      ta: (NUMBER_PROFILES[s]?.traitTa) || 'சமநிலையான எண் பலன்.',
      en: (NUMBER_PROFILES[s]?.traitEn) || 'Balanced numerological vibration.'
    };
    return { ...ch, score, tier, verdictTa, verdictEn, noteTa: cn.ta, noteEn: cn.en };
  }

  function suggestLuckySpellings(baseName, initialStr, dobInfo, maxResults = 8) {
    const raw = String(baseName || '').trim().replace(/[^A-Za-z\s]/g, '').replace(/\s+/g, ' ');
    if (!raw || raw.length < 2) return [];
    const initClean = String(initialStr || '').trim().replace(/[^A-Za-z]/g, '').toUpperCase();
    const prefix = initClean ? initClean + ' ' : '';

    const candidates = new Set();
    const words = raw.split(' ');
    const main = words[0];
    const rest = words.slice(1).join(' ');
    const addCand = (w) => {
      if (!w || w.length < 2) return;
      const full = (w + (rest ? ' ' + rest : '')).toUpperCase();
      if (full !== raw.toUpperCase()) candidates.add(full);
    };

    const up = main.toUpperCase();
    // Natural Indian/Tamil-English spelling tweaks
    const rules = [
      [/A$/, 'AA'], [/A$/, 'AH'], [/I$/, 'EE'], [/I$/, 'Y'], [/I$/, 'HI'], [/Y$/, 'I'], [/Y$/, 'EY'],
      [/N$/, 'NN'], [/N$/, 'NH'], [/R$/, 'RR'], [/L$/, 'LL'], [/M$/, 'MM'], [/S$/, 'SH'], [/S$/, 'SS'],
      [/K$/, 'CK'], [/K$/, 'KH'], [/T$/, 'TH'], [/D$/, 'DH'], [/U$/, 'OO'], [/E$/, 'EE'],
      [/SH/, 'S'], [/TH/, 'T'], [/DH/, 'D'], [/BH/, 'B'], [/KH/, 'K'], [/CK/, 'K'],
      [/AA/, 'A'], [/EE/, 'I'], [/OO/, 'U'], [/V/, 'W'], [/W/, 'V'],
      [/A/, 'AA'], [/I/, 'EE'], [/E/, 'EE'], [/K/, 'CK'], [/T/, 'TH'], [/S/, 'SH'], [/N/, 'NN'], [/R/, 'RR']
    ];

    for (const [rx, rep] of rules) {
      if (rx.test(up)) addCand(up.replace(rx, rep));
    }
    // Single-letter natural endings
    ['A', 'H', 'I', 'N', 'S', 'Y'].forEach(ch => {
      if (!up.endsWith(ch)) addCand(up + ch);
    });
    // Double one internal vowel or consonant
    for (let i = 1; i < up.length - 1; i++) {
      if ('AEIOU'.includes(up[i]) && up[i - 1] !== up[i] && up[i + 1] !== up[i]) {
        addCand(up.slice(0, i + 1) + up[i] + up.slice(i + 1));
      }
    }

    const scored = [];
    for (const cand of candidates) {
      const fullWithInit = prefix + cand;
      const ev = evaluateNameForDob(fullWithInit, dobInfo);
      if (ev.tier === 'excellent' || ev.tier === 'good') {
        // Prefer minimal edit distance (closer to original spelling) + highest tier
        const lenDiff = Math.abs(cand.length - raw.length);
        scored.push({
          name: fullWithInit,
          plainName: cand,
          total: ev.total,
          single: ev.single,
          tier: ev.tier,
          score: ev.score - lenDiff * 3,
          verdictTa: ev.verdictTa,
          noteTa: ev.noteTa
        });
      }
    }
    scored.sort((a, b) => b.score - a.score || a.name.length - b.name.length);
    return scored.slice(0, maxResults);
  }

  // ---------------- LO SHU GRID (3x3 VEDIC / CHINESE CHART) ----------------
  function computeLoShuGrid(dobStr) {
    const dobInfo = getCompatibleNumbersForDob(dobStr);
    const digitsStr = String(dobInfo.day).padStart(2, '0') + String(dobInfo.month).padStart(2, '0') + String(dobInfo.year);
    const counts = { 1:0, 2:0, 3:0, 4:0, 5:0, 6:0, 7:0, 8:0, 9:0 };
    for (const ch of digitsStr) {
      const n = Number(ch);
      if (n >= 1 && n <= 9) counts[n]++;
    }
    // Include Birth Number (if day >= 10) & Destiny Number (standard Lo Shu method)
    if (dobInfo.day >= 10 && dobInfo.birthNum >= 1 && dobInfo.birthNum <= 9) counts[dobInfo.birthNum]++;
    if (dobInfo.destinyNum >= 1 && dobInfo.destinyNum <= 9) counts[dobInfo.destinyNum]++;

    const PLANES_DEF = [
      { nums: [4, 9, 2], nameTa: 'அறிவுத் தளம் (Mental Plane)',      nameEn: 'Mental / Brain Power',  descTa: 'சிறந்த நினைவாற்றல் & புத்திசாலித்தனம்' },
      { nums: [3, 5, 7], nameTa: 'உணர்வுத் தளம் (Emotional Plane)',   nameEn: 'Emotional / Golden Heart', descTa: 'அன்பு, கலை & ஆன்மீக பலம்' },
      { nums: [8, 1, 6], nameTa: 'நடைமுறைத் தளம் (Practical Plane)',  nameEn: 'Practical / Wealth',    descTa: 'வியாபார அறிவு & பொருள் வளம்' },
      { nums: [4, 3, 8], nameTa: 'சிந்தனைத் தளம் (Thought Plane)',    nameEn: 'Thought / Planning',    descTa: 'திட்டமிடல் & தூரநோக்குப் பார்வை' },
      { nums: [9, 5, 1], nameTa: 'மனோபலத் தளம் (Willpower Plane)',   nameEn: 'Willpower / Success',   descTa: 'எடுத்த காரியத்தை முடிக்கும் உறுதி' },
      { nums: [2, 7, 6], nameTa: 'செயல் தளம் (Action Plane)',         nameEn: 'Action / Execution',    descTa: 'வேகமான செயல்பாடு & சுறுசுறுப்பு' },
      { nums: [4, 5, 6], nameTa: '⭐ தங்க ராஜயோகம் (Golden Raj Yoga)', nameEn: 'Golden Raj Yoga',       descTa: 'மிக உயர்ந்த செல்வம், பெயர் & புகழ்!' },
      { nums: [2, 5, 8], nameTa: '⭐ வெள்ளி ராஜயோகம் (Silver Raj Yoga)', nameEn: 'Silver Raj Yoga',     descTa: 'சொத்து, நிலம், வீடு & நிலையான வளம்!' }
    ];

    const strongPlanes = PLANES_DEF.filter(p => p.nums.every(n => counts[n] > 0));
    const REMEDIES = {
      1: { ta: 'சூரிய நமஸ்காரம் & கிழக்கு நோக்கி வேலை செய்தல் (Sun / Copper)', en: 'Offer water to rising Sun; keep a copper bowl in North.' },
      2: { ta: 'வெள்ளிப் பாத்திரத்தில் நீர் அருந்துதல், தாய் ஆசி பெறுதல்', en: 'Drink water in silver glass; wear white/pearl shades.' },
      3: { ta: 'வியாழன் தோறும் குரு வழிபாடு, துளசி / பச்சை செடி வளர்த்தல்', en: 'Keep indoor green plant in East; wear yellow on Thursdays.' },
      4: { ta: 'துளசி மாலை / மரப்பொருட்கள் தென்கிழக்கில் வைத்தல்', en: 'Keep wooden pen/decor in South-East; stay organized.' },
      5: { ta: 'பச்சை நிறம் பயன்படுத்துதல், புதன் தோறும் விஷ்ணு வழிபாடு', en: 'Use green accents; wear emerald/green thread on Wednesday.' },
      6: { ta: 'வெள்ளி தோறும் லட்சுமி வழிபாடு, கோல்டன்/சில்வர் வாட்ச் அணிதல்', en: 'Wear metallic watch (gold/silver); respect elders & family.' },
      7: { ta: 'வெள்ளி/மெட்டல் பிரேஸ்லெட் அணிதல், விநாயகர் வழிபாடு', en: 'Worship Lord Ganesha; wear silver/metal band on wrist.' },
      8: { ta: 'ஏழைகளுக்கு உதவுதல், சனி தோறும் எள் தீபம் ஏற்றுதல்', en: 'Practice charity & patience; keep crystal in North-East.' },
      9: { ta: 'செவ்வாய் தோறும் முருகர் வழிபாடு, தெற்கில் சிவப்பு விளக்கு', en: 'Worship Lord Murugan/Hanuman; use subtle red/coral accent.' }
    };

    const missing = [];
    for (let n = 1; n <= 9; n++) {
      if (counts[n] === 0) missing.push({ num: n, ...REMEDIES[n] });
    }
    return { dobInfo, counts, strongPlanes, missing };
  }

  // ---------------- VEHICLE & MOBILE NUMEROLOGY ----------------
  function analyzeVehicleNumber(plateStr, dobStr) {
    const clean = String(plateStr || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!clean) return null;
    const dobInfo = dobStr ? getCompatibleNumbersForDob(dobStr) : null;
    const fullChal = calculateChaldeanValue(clean);
    const digitsOnly = clean.replace(/[^0-9]/g, '');
    const last4 = digitsOnly.slice(-4);
    let last4Sum = 0;
    for (const c of last4) last4Sum += Number(c);
    const last4Single = reduceToSingle(last4Sum);

    const fullEval = dobInfo ? evaluateNameForDob(clean, dobInfo) : null;
    const last4Eval = dobInfo
      ? (() => {
          const isBest = dobInfo.bestSingles.includes(last4Single);
          const isGood = dobInfo.goodSingles.includes(last4Single);
          const isAvoid = dobInfo.avoidSingles.includes(last4Single);
          if (isAvoid) return { tier: 'avoid', verdictTa: '⚠️ சற்று கடினம் (Avoid)', verdictEn: 'Avoid' };
          if (isBest) return { tier: 'excellent', verdictTa: '⭐ மிக அதிர்ஷ்டம் (Excellent!)', verdictEn: 'Highly Lucky' };
          if (isGood) return { tier: 'good', verdictTa: '✅ நல்ல எண் (Good)', verdictEn: 'Good' };
          return { tier: 'neutral', verdictTa: '🟡 சாதாரணம் (Neutral)', verdictEn: 'Neutral' };
        })()
      : null;

    return { clean, fullChal, last4, last4Sum, last4Single, fullEval, last4Eval, dobInfo };
  }

  function analyzeMobileNumber(mobileStr, dobStr) {
    const digits = String(mobileStr || '').replace(/[^0-9]/g, '');
    if (digits.length < 6) return null;
    const dobInfo = dobStr ? getCompatibleNumbersForDob(dobStr) : null;
    let total = 0;
    const freq = {};
    for (const ch of digits) {
      const n = Number(ch);
      total += n;
      freq[n] = (freq[n] || 0) + 1;
    }
    const single = reduceToSingle(total);
    const cq = COMPOUND_QUALITY[total] || COMPOUND_QUALITY[single] || 'neutral';
    const has5 = (freq[5] || 0) > 0;
    const has6 = (freq[6] || 0) > 0;
    const has8Many = (freq[8] || 0) >= 3;
    const ev = dobInfo ? evaluateNameForDob(digits, dobInfo) : {
      total, single, quality: cq,
      tier: cq === 'excellent' ? 'excellent' : (cq === 'avoid' ? 'avoid' : 'good'),
      verdictTa: cq === 'excellent' ? '⭐ மிக அதிர்ஷ்ட எண்!' : (cq === 'avoid' ? '⚠️ தவிர்ப்பது நல்லது' : '✅ நல்ல எண்'),
      verdictEn: cq === 'excellent' ? 'Highly Lucky Mobile' : (cq === 'avoid' ? 'Avoid' : 'Good Mobile')
    };
    return { digits, total, single, quality: cq, freq, has5, has6, has8Many, eval: ev, dobInfo };
  }

  // ---------------- TRADITIONAL TAMIL 10 PORUTHAM + NADI + DOSHAM + DASA SANDHI ----------------
  const YONI_ENEMIES = [
    ['Horse', 'Buffalo'], ['Elephant', 'Lion'], ['Sheep', 'Monkey'],
    ['Serpent', 'Mongoose'], ['Dog', 'Deer'], ['Cat', 'Rat'], ['Cow', 'Tiger']
  ];
  function isYoniEnemy(a, b) {
    return YONI_ENEMIES.some(([x, y]) => (a === x && b === y) || (a === y && b === x));
  }

  const VEDHAI_PAIRS = [
    [0, 17], [1, 16], [2, 15], [3, 14], [5, 21], [6, 20], [7, 19],
    [8, 18], [9, 26], [10, 25], [11, 24], [12, 23],
    [4, 13], [13, 22], [4, 22] // Mrigasira - Chithirai - Avittam triad
  ];
  function isVedhai(n1, n2) {
    return VEDHAI_PAIRS.some(([a, b]) => (n1 === a && n2 === b) || (n1 === b && n2 === a));
  }

  function planetRel(p1, p2) {
    if (p1 === p2) return 'same';
    const info = PLANET_FRIENDS[p1];
    if (!info) return 'neutral';
    if (info.f.includes(p2)) return 'friend';
    if (info.e.includes(p2)) return 'enemy';
    return 'neutral';
  }

  function checkSevvaiAndRahuDosham(jath) {
    if (!jath || !Array.isArray(jath.planets)) return null;
    const mars = jath.planets.find(p => p.name === 'செவ்வாய்');
    const rahu = jath.planets.find(p => p.name === 'ராகு');
    const ketu = jath.planets.find(p => p.name === 'கேது');
    const moon = jath.planets.find(p => p.name === 'சந்திரன்');
    const venus = jath.planets.find(p => p.name === 'சுக்கிரன்');
    const lagna = jath.asc_sign;

    const houseFrom = (base, target) => ((target - base + 12) % 12) + 1;
    const doshaHouses = [2, 4, 7, 8, 12];
    const mFromLagna = mars ? houseFrom(lagna, mars.sign) : 0;
    const mFromMoon  = (mars && moon) ? houseFrom(moon.sign, mars.sign) : 0;
    const mFromVenus = (mars && venus) ? houseFrom(venus.sign, mars.sign) : 0;

    // Classical South Indian exemptions: Mars in own/exalted signs (Mesham 0, Viruchigam 7, Magaram 9) or Leo/Aquarius reduces Dosha
    const marsOwnSign = mars && [0, 7, 9].includes(mars.sign);
    const hasSevvai = (doshaHouses.includes(mFromLagna) || doshaHouses.includes(mFromMoon)) && !marsOwnSign;

    const rFromLagna = rahu ? houseFrom(lagna, rahu.sign) : 0;
    const kFromLagna = ketu ? houseFrom(lagna, ketu.sign) : 0;
    const hasRahuKetu = [1, 2, 7, 8].includes(rFromLagna) || [1, 2, 7, 8].includes(kFromLagna);

    return {
      hasSevvai,
      mFromLagna,
      mFromMoon,
      mFromVenus,
      marsOwnSign,
      hasRahuKetu,
      rFromLagna,
      kFromLagna
    };
  }

  function checkDasaSandhi(brideJath, groomJath) {
    if (!brideJath?.dashaList || !groomJath?.dashaList) return null;
    const now = Date.now();
    const horizon = now + 20 * 365.24 * 86400000;
    const conflicts = [];
    for (const bd of brideJath.dashaList) {
      const bt = bd.end.getTime();
      if (bt < now || bt > horizon) continue;
      for (const gd of groomJath.dashaList) {
        const gt = gd.end.getTime();
        if (gt < now || gt > horizon) continue;
        const diffDays = Math.abs(bt - gt) / 86400000;
        if (diffDays <= 365) {
          conflicts.push({
            brideLord: bd.lord,
            groomLord: gd.lord,
            brideEnd: bd.end,
            groomEnd: gd.end,
            diffMonths: Math.round(diffDays / 30)
          });
        }
      }
    }
    return { hasSandhi: conflicts.length > 0, conflicts: conflicts.slice(0, 2) };
  }

  /**
   * Computes authentic Tamil Nadu 10 Porutham + Nadi (+ optional Dosham & Dasa Sandhi when full charts supplied)
   * brideNakIdx: 0..26, brideRasiIdx: 0..11, groomNakIdx: 0..26, groomRasiIdx: 0..11
   */
  function computeThirumanaPorutham(brideNakIdx, brideRasiIdx, groomNakIdx, groomRasiIdx, brideJath = null, groomJath = null) {
    const bN = NAKSHATRAS[brideNakIdx];
    const gN = NAKSHATRAS[groomNakIdx];
    const bR = RASIS[brideRasiIdx];
    const gR = RASIS[groomRasiIdx];

    // Count from Bride's Nakshatra to Groom's Nakshatra (inclusive, 1..27)
    const nakCount = ((groomNakIdx - brideNakIdx + 27) % 27) + 1;
    // Count from Bride's Rasi to Groom's Rasi (inclusive, 1..12)
    const rasiCount = ((groomRasiIdx - brideRasiIdx + 12) % 12) + 1;

    const rows = [];
    const addRow = (num, ta, en, status, score, detailTa, detailEn, priority = false) => {
      // status: 'pass' | 'medium' | 'fail'
      rows.push({ num, ta, en, status, score, detailTa, detailEn, priority });
    };

    // 1. Dina Porutham (தினப் பொருத்தம்)
    const dinaRem = nakCount % 9;
    const sameStar = (brideNakIdx === groomNakIdx);
    const sameStarGood = [3, 5, 9, 12, 15, 21, 25, 26].includes(brideNakIdx);
    let dinaSt = 'fail', dinaSc = 0;
    if (sameStar) {
      dinaSt = sameStarGood ? 'pass' : 'medium';
      dinaSc = sameStarGood ? 1 : 0.5;
    } else if ([2, 4, 6, 8, 0].includes(dinaRem) || nakCount === 27) {
      dinaSt = 'pass'; dinaSc = 1;
    }
    addRow(1, 'தினப் பொருத்தம்', 'Dina Porutham', dinaSt, dinaSc,
      dinaSt === 'pass' ? `நட்சத்திர எண்ணிக்கை ${nakCount} — ஆரோக்கியம் & ஆயுள் சிறந்தது.` : (dinaSt === 'medium' ? `ஏக நட்சத்திரம் — மத்திமம்.` : `எண்ணிக்கை ${nakCount} — தினப் பொருத்தம் இல்லை.`),
      dinaSt === 'pass' ? `Count ${nakCount} — Good health & longevity.` : `Count ${nakCount} — Weak Dina match.`);

    // 2. Gana Porutham (கணப் பொருத்தம்)
    const GANA_NAMES = ['தேவ கணம் (Deva)', 'மனுஷ கணம் (Manusha)', 'ராட்சச கணம் (Rakshasa)'];
    let ganaSt = 'fail', ganaSc = 0;
    if (bN.gana === gN.gana) {
      ganaSt = 'pass'; ganaSc = 1;
    } else if ((bN.gana === 0 && gN.gana === 1) || (bN.gana === 1 && gN.gana === 0)) {
      ganaSt = 'pass'; ganaSc = 1;
    } else if (bN.gana === 0 && gN.gana === 2) {
      ganaSt = nakCount >= 14 ? 'medium' : 'fail';
      ganaSc = nakCount >= 14 ? 0.5 : 0;
    } else if (bN.gana === 2 && gN.gana === 0) {
      ganaSt = 'medium'; ganaSc = 0.5;
    } else {
      ganaSt = nakCount >= 14 ? 'medium' : 'fail';
      ganaSc = nakCount >= 14 ? 0.5 : 0;
    }
    addRow(2, 'கணப் பொருத்தம்', 'Gana Porutham', ganaSt, ganaSc,
      `பெண்: ${GANA_NAMES[bN.gana]} • ஆண்: ${GANA_NAMES[gN.gana]}`,
      `Bride: ${GANA_NAMES[bN.gana]} • Groom: ${GANA_NAMES[gN.gana]}`);

    // 3. Mahendra Porutham (மகேந்திரப் பொருத்தம்)
    const mahPass = [4, 7, 10, 13, 16, 19, 22, 25].includes(nakCount);
    addRow(3, 'மகேந்திரப் பொருத்தம்', 'Mahendra Porutham', mahPass ? 'pass' : 'fail', mahPass ? 1 : 0,
      mahPass ? `எண்ணிக்கை ${nakCount} — புத்திர பாக்கியம் & செல்வ வளம் உண்டு.` : `எண்ணிக்கை ${nakCount} — மகேந்திரப் பொருத்தம் இல்லை.`,
      mahPass ? `Count ${nakCount} — Favors progeny & prosperity.` : `Count ${nakCount} — Not in Mahendra positions.`);

    // 4. Stree Deergham (ஸ்திரீ தீர்க்கம்)
    const sdSt = nakCount >= 14 ? 'pass' : (nakCount >= 7 ? 'medium' : 'fail');
    const sdSc = sdSt === 'pass' ? 1 : (sdSt === 'medium' ? 0.5 : 0);
    addRow(4, 'ஸ்திரீ தீர்க்கம்', 'Stree Deergham', sdSt, sdSc,
      sdSt === 'pass' ? `எண்ணிக்கை ${nakCount} (≥14) — உத்தமம், சகல சௌபாக்கியம்.` : (sdSt === 'medium' ? `எண்ணிக்கை ${nakCount} (7–13) — மத்திமம்.` : `எண்ணிக்கை ${nakCount} (<7) — குறைவு.`),
      sdSt === 'pass' ? `Count ${nakCount} — Strong well-being & wealth.` : `Count ${nakCount} — ${sdSt === 'medium' ? 'Moderate' : 'Short'} distance.`);

    // 5. Yoni Porutham (யோனிப் பொருத்தம்)
    let yoniSt = 'pass', yoniSc = 1;
    if (isYoniEnemy(bN.yoni, gN.yoni)) {
      yoniSt = 'fail'; yoniSc = 0;
    } else if (bN.yoni === gN.yoni) {
      yoniSt = 'pass'; yoniSc = 1;
    } else {
      yoniSt = (bN.ySex === 'F' && gN.ySex === 'M') ? 'pass' : 'medium';
      yoniSc = yoniSt === 'pass' ? 1 : 0.75;
    }
    addRow(5, 'யோனிப் பொருத்தம்', 'Yoni Porutham', yoniSt, yoniSc,
      `பெண்: ${bN.yoni} (${bN.ySex}) • ஆண்: ${gN.yoni} (${gN.ySex})` + (yoniSt === 'fail' ? ' — பகை யோனி!' : ' — அன்னியோன்னியம் நன்று.'),
      `Bride: ${bN.yoni} • Groom: ${gN.yoni}` + (yoniSt === 'fail' ? ' — Enemy pair!' : ' — Compatible.'));

    // 6. Rasi Porutham (ராசிப் பொருத்தம்)
    let rasiSt = 'fail', rasiSc = 0;
    if ([7, 9, 10, 11, 12].includes(rasiCount)) {
      rasiSt = 'pass'; rasiSc = 1;
    } else if (rasiCount === 1) {
      // Same Rasi: pass if Groom Nakshatra is after Bride Nakshatra (or different acceptable)
      rasiSt = groomNakIdx >= brideNakIdx ? 'pass' : 'medium';
      rasiSc = rasiSt === 'pass' ? 1 : 0.5;
    } else if (rasiCount === 4 || rasiCount === 3) {
      rasiSt = 'medium'; rasiSc = 0.5;
    } else if (rasiCount === 6 || rasiCount === 8) {
      // Shashtashtaka exception if same lord or mutual friends
      const r1 = planetRel(bR.lord, gR.lord);
      const r2 = planetRel(gR.lord, bR.lord);
      if (bR.lord === gR.lord || (r1 === 'friend' && r2 === 'friend')) {
        rasiSt = 'medium'; rasiSc = 0.5;
      }
    }
    addRow(6, 'ராசிப் பொருத்தம்', 'Rasi Porutham', rasiSt, rasiSc,
      `${bR.ta} → ${gR.ta} (எண்ணிக்கை ${rasiCount}) — ` + (rasiSt === 'pass' ? 'குடும்ப விருத்தி உத்தமம்.' : (rasiSt === 'medium' ? 'மத்திம பொருத்தம்.' : 'ராசிப் பொருத்தம் குறைவு.')),
      `${bR.en} → ${gR.en} (Count ${rasiCount})`);

    // 7. Rasi Adhipathi Porutham (ராசி அதிபதி)
    const relBG = planetRel(bR.lord, gR.lord);
    const relGB = planetRel(gR.lord, bR.lord);
    let raSt = 'fail', raSc = 0;
    if (relBG === 'same' || (relBG === 'friend' && relGB === 'friend') || (relBG === 'friend' && relGB === 'neutral') || (relBG === 'neutral' && relGB === 'friend')) {
      raSt = 'pass'; raSc = 1;
    } else if ((relBG === 'neutral' && relGB === 'neutral') || (relBG === 'friend' && relGB === 'enemy') || (relBG === 'enemy' && relGB === 'friend')) {
      raSt = 'medium'; raSc = 0.5;
    }
    addRow(7, 'ராசி அதிபதி', 'Rasi Adhipathi', raSt, raSc,
      `பெண் அதிபதி: ${bR.lordTa} • ஆண் அதிபதி: ${gR.lordTa} — ` + (raSt === 'pass' ? 'நட்பு / சமம் (உத்தமம்).' : (raSt === 'medium' ? 'மத்திமம்.' : 'பகை கிரகங்கள்.')),
      `Lords: ${bR.lord} & ${gR.lord}`);

    // 8. Vasiya Porutham (வசியப் பொருத்தம்)
    const vasPass = bR.vasiya.includes(groomRasiIdx) || gR.vasiya.includes(brideRasiIdx);
    addRow(8, 'வசியப் பொருத்தம்', 'Vasiya Porutham', vasPass ? 'pass' : 'fail', vasPass ? 1 : 0,
      vasPass ? 'அன்பு, ஈர்ப்பு & ஒற்றுமை மிகுந்த வசியப் பொருத்தம் உண்டு.' : 'நேரடி வசியம் இல்லை (பிற பொருத்தங்கள் நன்றாக இருந்தால் போதும்).',
      vasPass ? 'Mutual attraction & strong bonding.' : 'No direct Vasiya (optional if major checks pass).');

    // 9. Rajju Porutham (ரஜ்ஜுப் பொருத்தம்) — PRIORITY!
    const RAJJU_NAMES = ['பாத ரஜ்ஜு (Pada)', 'தொடை/கடி ரஜ்ஜு (Kati)', 'வயிறு/உதர ரஜ்ஜு (Udara)', 'கழுத்து/கண்ட ரஜ்ஜு (Kanta)', 'சிரசு ரஜ்ஜு (Siro)'];
    let rajSt = 'pass', rajSc = 1;
    if (bN.rajju === gN.rajju) {
      // Arohana + Avarohana on same non-Siro Rajju is sometimes treated as medium exception, Siro/Kanta strict fail
      if (bN.rajju !== 4 && bN.rajju !== 3 && bN.rajjuDir !== gN.rajjuDir) {
        rajSt = 'medium'; rajSc = 0.5;
      } else {
        rajSt = 'fail'; rajSc = 0;
      }
    }
    addRow(9, 'ரஜ்ஜுப் பொருத்தம் ★', 'Rajju Porutham (Priority)', rajSt, rajSc,
      rajSt === 'pass'
        ? `வேறு வேறு ரஜ்ஜு (${RAJJU_NAMES[bN.rajju]} / ${RAJJU_NAMES[gN.rajju]}) — தீர்க்க சுமங்கலி & ஆயுள் உத்தமம்!`
        : `⚠️ ஒரே ரஜ்ஜு (${RAJJU_NAMES[bN.rajju]}) — ரஜ்ஜு தோஷம் உள்ளது!`,
      rajSt === 'pass'
        ? `Different Rajju (${RAJJU_NAMES[bN.rajju]} vs ${RAJJU_NAMES[gN.rajju]}) — Excellent!`
        : `Same Rajju (${RAJJU_NAMES[bN.rajju]}) — Major priority warning!`, true);

    // 10. Vedhai Porutham (வேதைப் பொருத்தம்) — PRIORITY!
    const vedFail = isVedhai(brideNakIdx, groomNakIdx);
    addRow(10, 'வேதைப் பொருத்தம் ★', 'Vedhai Porutham (Priority)', vedFail ? 'fail' : 'pass', vedFail ? 0 : 1,
      vedFail ? '⚠️ வேதை நட்சத்திரங்கள் — பொருத்தம் இல்லை (தவிர்க்கவும்)!' : 'வேதை தோஷம் இல்லை — உத்தமம்!',
      vedFail ? 'Incompatible Vedhai pair — Avoid!' : 'No Vedhai affliction — Excellent!', true);

    // Bonus 11: Nadi Porutham (நாடிப் பொருத்தம்)
    const NADI_NAMES = ['ஆதி நாடி (Vata)', 'மத்திய நாடி (Pitta)', 'அந்திய நாடி (Kapha)'];
    const nadiPass = bN.nadi !== gN.nadi;
    const nadiRow = {
      ta: 'நாடிப் பொருத்தம் (Bonus)',
      en: 'Nadi Porutham',
      status: nadiPass ? 'pass' : 'medium',
      detailTa: `பெண்: ${NADI_NAMES[bN.nadi]} • ஆண்: ${NADI_NAMES[gN.nadi]} — ${nadiPass ? 'உத்தமம் (வேறு நாடி)' : 'ஏக நாடி (மத்திமம்)'}`,
      detailEn: `${NADI_NAMES[bN.nadi]} vs ${NADI_NAMES[gN.nadi]}`
    };

    const totalScore = Math.round(rows.reduce((acc, r) => acc + r.score, 0) * 10) / 10;
    const passCount = rows.filter(r => r.status === 'pass').length;
    const rajjuOk = rajSt !== 'fail';
    const vedhaiOk = !vedFail;

    let verdictTier = 'good';
    let verdictTa = '';
    let verdictEn = '';
    if (!rajjuOk || !vedhaiOk) {
      verdictTier = 'avoid';
      verdictTa = '⚠️ ரஜ்ஜு / வேதை தோஷம் — ஜோதிடர் ஆலோசனை அவசியம் (தவிர்ப்பது நல்லது)';
      verdictEn = 'Not Recommended — Major Rajju / Vedhai Affliction';
    } else if (totalScore >= 7.5) {
      verdictTier = 'excellent';
      verdictTa = '⭐ உத்தமப் பொருத்தம்! திருமணம் செய்ய மிகவும் சிறந்தது';
      verdictEn = 'Utthamam — Highly Compatible & Recommended!';
    } else if (totalScore >= 5.5) {
      verdictTier = 'good';
      verdictTa = '✅ மத்திம / நல்ல பொருத்தம் — ஜாதக கட்டம் பார்த்துச் சேர்க்கலாம்';
      verdictEn = 'Madhyamam / Good — Compatible (Review Horoscope Charts)';
    } else {
      verdictTier = 'avoid';
      verdictTa = '⚠️ பொருத்தம் குறைவு — வேறு வரன் பார்ப்பது சிறந்தது';
      verdictEn = 'Low Compatibility Score — Better to Consider Other Matches';
    }

    // Optional Dosham & Dasa Sandhi when full charts provided
    const brideDosham = checkSevvaiAndRahuDosham(brideJath);
    const groomDosham = checkSevvaiAndRahuDosham(groomJath);
    const dasaSandhi = checkDasaSandhi(brideJath, groomJath);

    let doshamMatchNoteTa = '';
    if (brideDosham && groomDosham) {
      if (brideDosham.hasSevvai === groomDosham.hasSevvai) {
        doshamMatchNoteTa = brideDosham.hasSevvai
          ? '✅ இருவருக்கும் செவ்வாய் தோஷம் சமமாக உள்ளது — தோஷ சமம் (சேர்க்கலாம்)!'
          : '✅ இருவருக்கும் செவ்வாய் தோஷம் இல்லை — சுத்த ஜாதகம்!';
      } else {
        doshamMatchNoteTa = '⚠️ ஒருவருக்கு மட்டும் செவ்வாய் தோஷம் உள்ளது — ஜோதிடர் சரிபார்ப்பு அவசியம்.';
      }
    }

    return {
      brideNak: bN, groomNak: gN,
      brideRasi: bR, groomRasi: gR,
      nakCount, rasiCount,
      rows, nadiRow,
      totalScore, passCount,
      rajjuOk, vedhaiOk,
      verdictTier, verdictTa, verdictEn,
      brideDosham, groomDosham, doshamMatchNoteTa,
      dasaSandhi
    };
  }

  function findNakIndexFromTamil(nakTa) {
    const clean = String(nakTa || '').trim();
    const idx = NAKSHATRAS.findIndex(n => n.ta === clean);
    if (idx >= 0) return idx;
    return Math.max(0, NAKSHATRAS.findIndex(n => clean.includes(n.ta.slice(0, 3))));
  }

  global.RagaiAstroNumEngine = {
    RASIS,
    NAKSHATRAS,
    CHALDEAN_MAP,
    NUMBER_PROFILES,
    COMPOUND_QUALITY,
    COMPOUND_NOTES,
    reduceToSingle,
    parseDobParts,
    calculateChaldeanValue,
    getCompatibleNumbersForDob,
    evaluateNameForDob,
    suggestLuckySpellings,
    computeLoShuGrid,
    analyzeVehicleNumber,
    analyzeMobileNumber,
    computeThirumanaPorutham,
    findNakIndexFromTamil
  };
})(window);
