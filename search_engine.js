(function (global) {
  "use strict";

  const LATIN_DIGRAPHS = [
    ["sh", "შ"], ["ch", "ჩ"], ["dz", "ძ"], ["ts", "ც"], ["gh", "ღ"], ["kh", "ხ"], ["zh", "ჟ"]
  ];
  const LATIN_CHARS = {
    a: "ა", b: "ბ", g: "გ", d: "დ", e: "ე", v: "ვ", z: "ზ", T: "თ", t: "ტ",
    i: "ი", k: "კ", l: "ლ", m: "მ", n: "ნ", o: "ო", p: "პ", J: "ჟ", j: "ჯ",
    r: "რ", s: "ს", u: "უ", f: "ფ", q: "ქ", R: "ღ", y: "ყ", S: "შ", C: "ჩ",
    c: "ც", Z: "ძ", w: "წ", W: "ჭ", x: "ხ", h: "ჰ"
  };

  const LOOSE_MAP = {
    "ღ": "გ", "თ": "ტ", "ქ": "კ", "ფ": "პ", "წ": "ც", "ჭ": "ჩ", "ყ": "კ", "ჰ": "ხ", "ჟ": "ზ", "ძ": "ზ"
  };

  function looseKa(s) {
    return (s || "").toLowerCase().replace(/[ღთქფწჭყჰჟძ]/g, (c) => LOOSE_MAP[c]);
  }

  function latinToGeorgian(str) {
    if (!/[a-zA-Z]/.test(str)) return "";
    let out = str;
    const acronyms = /\b(dm|mdm|mg|pg|rk|nlr|db|tk|sk|nrd|nrp|nonrp|ooc|ic|gz|rz|lz|fz|hw|rp|ck|afk|warn|ban|mute|gunban|demorgan|ssg|sis|sps|ems|ng|swap|loot|code|gov|capture|airdrop|raid)\b/gi;
    const placeholders = [];
    out = out.replace(acronyms, (m) => {
      placeholders.push(m);
      return ` \u0001${placeholders.length - 1}\u0002 `;
    });
    for (const [lat, geo] of LATIN_DIGRAPHS) {
      out = out.replace(new RegExp(lat, "gi"), geo);
    }
    out = out.replace(/[A-Za-z]/g, (ch) => LATIN_CHARS[ch] || LATIN_CHARS[ch.toLowerCase()] || ch);
    out = out.replace(/\u0001(\d+)\u0002/g, (_, i) => placeholders[Number(i)]);
    return out;
  }

  const KA_SUFFIXES = [
    "ებისთვის", "ებისგან", "ებისადმი", "ებიდან", "ებამდე", "ებით", "ების", "ებს", "ები",
    "ისთვის", "ისგან", "ისადმი", "იდან", "ამდე", "ებში", "ებზე", "ებმა", "თან",
    "ზე", "ში", "გან", "დან", "ით", "ის", "მა", "მდე", "ად", "ო", "ს", "ი", "ა"
  ];

  function stemKa(w) {
    const s = (w || "").toLowerCase().trim();
    if (s.length <= 3) return s;
    for (const suf of KA_SUFFIXES) {
      if (s.length - suf.length >= 3 && s.endsWith(suf)) {
        return s.slice(0, -suf.length);
      }
    }
    return s;
  }

  const STOP_WORDS = new Set([
    "რა", "არის", "არი", "იყო", "იყოს", "როგორ", "რამდენი", "რამდენ", "შეიძლება", "თუ", "არა", "და", "ან",
    "რომ", "აქვს", "აქვთ", "მითხარი", "ამიხსენი", "წესი", "წესები", "კანონი", "მუხლი", "შესახებ",
    "მიხედვით", "დროს", "შემთხვევაში", "უნდა", "მე", "შენ", "ის", "მათ", "ჩემი", "ჩვენ", "ვინმე", "ვინმეს",
    "მაინტერესებს", "გთხოვ", "სად", "ვინ", "ვის", "რას", "ნიშნავს", "ხდება", "სასჯელი", "მომივა",
    "მოსულა", "მაქვს", "შემიძლია", "მერე", "როცა", "თუკი", "რატომ", "ხომ", "არსებობს", "საჭიროა", "მჭირდება",
    "რავქნა", "ვქნა", "რავქნათ", "ვქნათ", "გავაკეთო", "მირჩიე", "რჩევა", "რჩევები", "მოვიქცე", "ქნა"
  ]);

  // Colloquial Georgian & RP slang -> Official legal/rule vocabulary
  const CONCEPT_SYNONYMS = {
    "სსკ": ["სისხლის სამართლის კოდექსი", "სსკ"],
    "ასკ": ["ადმინისტრაციულ სამართალდარღვევათა კოდექსი", "ასკ"],
    "სუს": ["სახელმწიფო უსაფრთხოების სამსახური", "სუს"],
    "სსს": ["სპეციალური საგამოძიებო სამსახური", "სსს"],
    "სპს": ["სპეციალური პენიტენციური სამსახური", "სპს"],
    "სსდ": ["სასწრაფო სამედიცინო დახმარება", "სსდ"],
    "მედიკოს": ["სსდ", "სასწრაფო სამედიცინო"],
    "ექიმ": ["სსდ", "სასწრაფო სამედიცინო"],
    "სასწრაფ": ["სსდ"],
    "კრაიმ": ["კრიმინალურ", "ბანდ", "ბაიკერ"],
    "ბანდ": ["კრიმინალურ", "ბანდ"],
    "მაფი": ["კრიმინალურ", "ბანდ", "ბაიკერ", "საოჯახო"],
    "ბაიკერ": ["ბაიკერ", "the lost mc", "angels of death", "ბენზინგასამართ"],
    "მოტოკლუბ": ["ბაიკერ", "the lost mc", "angels of death"],
    "ბალას": ["ballas"],
    "ვაგოს": ["vagos"],
    "მარაბუნტ": ["marabunta"],
    "ფემილი": ["families", "საოჯახო"],
    "ლოსტ": ["the lost mc"],
    "ანგელ": ["angels of death"],
    "პრავა": ["მართვის მოწმობა", "მართვის უფლებ"],
    "პრავ": ["მართვის მოწმობა"],
    "ბრონ": ["ჯავშანჟილეტ"],
    "ჟილეტ": ["ჯავშანჟილეტ"],
    "სროკ": ["თავისუფლების აღკვეთა", "პატიმრობა", "ვადა"],
    "ციხ": ["თავისუფლების აღკვეთა", "პატიმრობა", "სპს"],
    "ოტკატ": ["ვიდეოჩანაწერ", "ვიდეოფიქსაც"],
    "ფრაპს": ["ვიდეოჩანაწერ", "ვიდეოფიქსაც"],
    "ლივ": ["თამაშიდან გასვლა"],
    "ქრაშ": ["ტექნიკური გაუმართაობა", "თამაშიდან გასვლა"],
    "კრაშ": ["ტექნიკური გაუმართაობა", "თამაშიდან გასვლა"],
    "ტვინკ": ["ტვინკ", "მულტიაქაუნთინგი", "ორი სხვადასხვა პერსონაჟი"],
    "კაპტ": ["ტერიტორიისთვის ომის"],
    "კაპტურ": ["ტერიტორიისთვის ომის"],
    "ფზ": ["fz", "გვარდია"],
    "გეტო": ["ghetto", "red zone"],
    "დრესკოდ": ["დრეს-კოდ", "70%"],
    "ფურა": ["შორეული რეისების მძღოლ"],
    "დალნობო": ["შორეული რეისების მძღოლ"],
    "მაგინ": ["შეურაცხყოფ", "კამათი", "dm"],
    "გინებ": ["შეურაცხყოფ", "ნათესავების"],
    "მოვკლ": ["მკვლელობ", "dm"],
    "მოკვლ": ["მკვლელობ", "dm"],
    "გამაჩერ": ["ტრაფიკ-სტოპ", "სატრანსპორტო საშუალების გაჩერებ"],
    "გადმოვიდ": ["ავტომობილიდან", "გადმოსვლა", "სალონში"],
    "გადავიდ": ["ავტომობილიდან", "გადმოსვლა", "სალონში"],
    "გადასვლ": ["ავტომობილიდან", "გადმოსვლა"],
    "მანქან": ["სატრანსპორტო საშუალებ", "ავტომობილ"],
    "პატრულ": ["პოლიცი", "სპრგ", "ტრაფიკ-სტოპ"],
    "ბორკილ": ["ხელბორკილ", "დაკავებ"],
    "ტეიზერ": ["taser", "ელექტროშოკერ", "სპეციალურ"],
    "დუბინკ": ["ხელკეტ"],
    "დანა": ["ცივი იარაღი"],
    "კასტეტ": ["ცივი იარაღი"],
    "gz": ["green zone"],
    "rz": ["red zone"],
    "lz": ["light zone"],
    "დმ": ["dm"],
    "მგ": ["mg"],
    "პგ": ["pg"],
    "რკ": ["rk"],
    "დბ": ["db"],
    "ტკ": ["tk"],
    "სკ": ["sk"],
    "დემორგან": ["demorgan"],
    "ვარნ": ["warn"],
    "ვორნ": ["warn"],
    "ბან": ["ban"],
    "განბან": ["gunban"],
    "მიუთ": ["mute"],
    "მუტ": ["mute"],
    "გოვ": ["/gov", "მთავრობ"],
    "აირდროპ": ["airdrop"],
    "ჰამერ": ["ჰამერების ომი"],
    "დილერ": ["უბნის კონტაქტები"],
    "რეიდ": ["რეიდის წესები"]
  };

  // Semantic Intents: understand what the player is REALLY asking in conversational Georgian
  const INTENTS = [
    {
      id: "traffic_stop_exit",
      label: "ტრაფიკ-სტოპი — პოლიციის მიერ გაჩერება და მძღოლის ქცევა",
      simpleExplain: {
        summary: "არა — პოლიციელის ბრძანების გარეშე მანქანიდან არ გადახვიდე. ჩააქრე ძრავა და სალონში დარჩი.",
        bullets: [
          "ტრაფიკ-სტოპზე მოქმედებს 3 მოთხოვნისა და 10-წამიანი ინტერვალის წესი.",
          "გაჩერების შემდეგ ძრავა უნდა ჩააქრო და თანამშრომლის ნებართვის გარეშე ავტომობილიდან არ გადმოხვიდე.",
          "3 მოთხოვნის შემდეგ გაქცევა ისჯება $10,000 ჯარიმით, 48 საათით მართვის მოწმობის ჩამორთმევით და 30 წუთამდე პატიმრობით."
        ]
      },
      anyGroups: [
        ["გამაჩერ", "გააჩერ", "ტრაფიკ", "პატრულ", "პოლიცი", "ციმციმ", "სირენ"],
        ["მანქანიდ", "გადმოვიდ", "გადავიდ", "გადმოსვლ", "სალონ", "ძრავ", "საჭე", "გაქცევ", "3 მოთხოვნ", "სამი მოთხოვნ", "10 წამ"]
      ],
      singleTriggers: ["ტრაფიკ-სტოპ", "ტრაფიკ სტოპ", "სამი მოთხოვნის", "მანქანიდან გადმოვიდ", "მანქანიდან გადავიდ"],
      boostDocs: ["NG შტატის საგზაო კოდექსი"],
      boostHeadings: ["მუხლი 5.", "მუხლი 6.", "მუხლი 4."],
      extraTerms: ["ტრაფიკ-სტოპი", "გაჩერებისას", "ავტომობილიდან", "სამი მოთხოვნის"]
    },
    {
      id: "road_license_belt",
      label: "საგზაო წესები — მართვის მოწმობა, ღვედი და ევაკუაცია",
      anyGroups: [
        ["პრავ", "მართვის მოწმ", "ღვედ", "ჩაფხუტ", "ევაკუატ", "პარკირ", "დგომ", "ჯარიმ"],
        ["მანქან", "მოტო", "გზა", "საგზაო", "პოლიცი", "შეიძლებ", "რამდენ"]
      ],
      singleTriggers: ["მართვის მოწმობ", "უმოწმებოდ", "ღვედის გარეშე", "უსაფრთხოების ღვედ", "საჯარიმო სადგომ"],
      boostDocs: ["NG შტატის საგზაო კოდექსი"],
      boostHeadings: ["მუხლი 7.", "მუხლი 8."],
      extraTerms: ["მართვის მოწმობა", "უსაფრთხოების ღვედები", "ჩაფხუტ"]
    },
    {
      id: "rob_medic_workers",
      label: "საბაზისო სამუშაოების მუშაკების (სსდ, მექანიკოსი და სხვ.) ძარცვა/გატაცება",
      simpleExplain: {
        summary: "არა, კატეგორიულად აკრძალულია — სასწრაფოს (სსდ) თანამშრომლებისა და საბაზისო სამუშაოების მუშაკების ძარცვა ან გატაცება არ შეიძლება.",
        bullets: [
          "აკრძალვა ეხება მედიკოსებს (სსდ), მეხანძრეებს, მექანიკოსებს, ელექტრიკოსებს, ნაგვის შემგროვებლებს და ავტობუსის მძღოლებს.",
          "ეს წესი პირდაპირ წერია ძარცვისა და გატაცების წესების 1.9 პუნქტში."
        ]
      },
      anyGroups: [
        ["მედიკ", "ექიმ", "სასწრაფ", "სსდ", "მეხანძრ", "მექანიკ", "ელექტრიკ", "ნაგვ", "ავტობუს", "მუშა", "სამუშაო"],
        ["ძარცვ", "გაძარცვ", "გატაც", "გამიტაც", "მძევალ"]
      ],
      singleTriggers: ["მედიკოსის გაძარცვ", "სასწრაფოს გაძარცვ", "საბაზისო სამუშაოების მუშაკ"],
      boostDocs: ["ძარცვისა და გატაცების წესები"],
      boostHeadings: ["1.9."],
      extraTerms: ["საბაზისო სამუშაოების მუშაკების", "სსდ-ის თანამშრომლების", "ძარცვა ან გატაცება"]
    },
    {
      id: "robbery_rules",
      label: "ძარცვის წესები (ფრაზა, მინიმალური რაოდენობა, ფურა, ხამუთი)",
      anyGroups: [
        ["ძარცვ", "გაძარცვ", "მძარცველ"],
        ["რამდენ", "კაც", "მინიმ", "გეტო", "ფურა", "დალნობო", "ხამუთ", "ფრაზ", "შეიძლებ", "წეს", "მანქან", "ბანკ", "ბიზნეს"]
      ],
      singleTriggers: ["გაჩერდით, ეს ძარცვაა", "ხამუთებით", "ფურით მომუშავე"],
      boostDocs: ["ძარცვისა და გატაცების წესები", "ბიზნესებისა და ბანკების ძარცვა"],
      boostHeadings: ["2.1.", "2.2.", "1.1.", "2.4."],
      extraTerms: ["ძარცვის წესები", "2 მძარცველი", "გაჩერდით"]
    },
    {
      id: "kidnap_rules",
      label: "გატაცების წესები (მინიმალური ხალხი, გამოსასყიდი, /gov, ვიდეო)",
      anyGroups: [
        ["გატაც", "მძევ", "გამტაცებ"],
        ["რამდენ", "კაც", "ფულ", "გამოსასყიდ", "თანხ", "ლიდერ", "ვიდეო", "გოვ", "gov", "შტურმ", "დერეფან", "უკაცრიელ"]
      ],
      singleTriggers: ["გამოსასყიდის მაქსიმალურ", "მწვანე დერეფან", "გამტაცებლების მინიმალურ"],
      boostDocs: ["ძარცვისა და გატაცების წესები"],
      boostHeadings: ["3.1.", "3.2.", "3.4.", "3.6.", "3.11."],
      extraTerms: ["გამოსასყიდის მაქსიმალური", "გამტაცებლების მინიმალური", "4 პირი", "/gov"]
    },
    {
      id: "dm_insult_kill",
      label: "DM — უმიზეზო მკვლელობა, კამათი და სროლა",
      simpleExplain: {
        summary: "არა — უბრალო კამათი ან შეურაცხყოფა მკვლელობის საკმარისი მიზეზი არ არის. უმიზეზოდ სროლა ან მოკვლა არის DM და ისჯება.",
        bullets: [
          "DM (საკმარისი IC-მიზეზის გარეშე ზიანი ან მკვლელობა): სასჯელი GunBan 30-დან 360 წუთამდე.",
          "MDM (მასობრივი DM 3-ზე მეტ მოთამაშეზე): სასჯელი GunBan 120-დან 720 წუთამდე.",
          "გამონაკლისია მხოლოდ რეალური საფრთხე, ღია კონფლიქტის სერიოზული IC-მიზეზი ან წითელი ზონის ღამის წესები."
        ]
      },
      anyGroups: [
        ["მაგინ", "გინებ", "შეურაცხ", "კამათ", "მიზეზ", "უმიზეზ", "პროვოკაც"],
        ["მოკვლ", "მოვკლ", "მომკლ", "სროლ", "ვესროლ", "მესროლ", "ზიან", "dm", "დმ"]
      ],
      singleTriggers: ["რა არის dm", "უმიზეზოდ მკვლელ", "უმნიშვნელო კამათ", "mdm", "dm-car", "tk", "sk"],
      boostDocs: ["NG GTA 5 RP პროექტის ოფიციალური წესები"],
      boostHeadings: ["4.1.", "4.1.1.", "4.6.", "7.2.", "7.3."],
      extraTerms: ["4.1. dm", "უმნიშვნელო კამათი", "საკმარისი ic-მიზეზის გარეშე"]
    },
    {
      id: "death_rk_nlr",
      label: "სიკვდილის შემდეგ დაბრუნება და დავიწყება (RK / NLR / CK)",
      simpleExplain: {
        summary: "არა — სიკვდილის შემდეგ 15 წუთის განმავლობაში დაღუპვის ადგილზე დაბრუნება და შურისძიება აკრძალულია.",
        bullets: [
          "RK (Revenge Kill): სიკვდილიდან 15 წუთში იმავე ადგილას დაბრუნება ან შურისძიება აკრძალულია.",
          "NLR (New Life Rule): საავადმყოფოში გაჩენისას პერსონაჟს ბოლო 15 წუთის მოვლენები ავიწყდება."
        ]
      },
      anyGroups: [
        ["სიკვდ", "მოვკვდ", "მომკლ", "საავადმყოფ", "რესპაუნ"],
        ["დაბრუნ", "უკან", "დავიწყ", "მახსოვ", "შურისძ", "15 წუთ", "rk", "nlr", "ck"]
      ],
      singleTriggers: ["revenge kill", "new life rule", "character kill", "სიკვდილიდან 15 წუთ"],
      boostDocs: ["NG GTA 5 RP პროექტის ოფიციალური წესები"],
      boostHeadings: ["3.4.", "3.4.1.", "3.6.", "3.7."],
      extraTerms: ["rk", "nlr", "15 წუთის განმავლობაში", "ავიწყდება"]
    },
    {
      id: "combat_log_evade",
      label: "თამაშიდან გასვლა (ლივი/ქრაში) და RP-ისთვის თავის არიდება",
      simpleExplain: {
        summary: "არა — RP-სიტუაციის (დაკავება, სროლა, ძარცვა) დროს თამაშიდან გასვლა ან RP-ისთვის თავის არიდება მკაცრად აკრძალულია.",
        bullets: [
          "სასჯელი: Demorgan 120-დან 480 წუთამდე.",
          "ტექნიკური ქრაშის შემთხვევაში საჭიროა დროულად დაბრუნება და სიტუაციის გაგრძელება."
        ]
      },
      anyGroups: [
        ["თამაშიდ", "გასვლ", "გავიდ", "ლივ", "ქრაშ", "კრაშ", "წყალ", "გაჭიანურ"],
        ["დაკავ", "არპ", "rp", "სროლ", "დევნ", "ძარცვ", "ბორკილ", "სასჯელ", "რა მომივა"]
      ],
      singleTriggers: ["თამაშიდან გასვლა rp", "rp-ისთვის თავის არიდებ", "rp სიტუაციის გაჭიანურებ"],
      boostDocs: ["NG GTA 5 RP პროექტის ოფიციალური წესები"],
      boostHeadings: ["6.1.", "6.1.1.", "6.2."],
      extraTerms: ["თამაშიდან გასვლა", "თავის არიდება", "120-480 წთ"]
    },
    {
      id: "mg_ooc_stream",
      label: "MG (MetaGaming), Discord, სტრიმსნაიპინგი და ფარული აგენტების დაცვა",
      simpleExplain: {
        summary: "არა — Discord-იდან, სტრიმიდან ან სხვა OOC წყაროდან მიღებული ინფორმაციის თამაშში გამოყენება აკრძალულია (MG).",
        bullets: [
          "MG (MetaGaming) ისჯება Mute-ით 30-დან 120 წუთამდე.",
          "ასევე აკრძალულია სტრიმსნაიპინგი და OOC-ინფორმაციით ფარული აგენტის ამოცნობა."
        ]
      },
      anyGroups: [
        ["დისკორდ", "discord", "სტრიმ", "ტელეგრამ", "აიდი", "static id", "ოოც", "ooc", "ხმით ამოცნ"],
        ["თამაშ", "ინფორმაც", "გამოყენ", "შეიძლებ", "ფარულ", "აგენტ", "მგ", "mg"]
      ],
      singleTriggers: ["metagaming", "სტრიმსნაიპინგ", "მეგობარმა დისკორდ"],
      boostDocs: ["NG GTA 5 RP პროექტის ოფიციალური წესები", "სახელმწიფო ორგანიზაციების ზოგადი წესები"],
      boostHeadings: ["3.2.", "2.20.", "17.1.", "1.7.1."],
      extraTerms: ["metagaming", "discord", "სტრიმსნაიპინგი"]
    },
    {
      id: "zones_ghetto_night",
      label: "სათამაშო ზონები — Green Zone, Red Zone (გეტო) და ღამის წესები",
      anyGroups: [
        ["ზონ", "გეტო", "ghetto", "მწვანე", "წითელ", "ლაით", "ბანკ", "კაზინო", "მერი", "სახლ"],
        ["სროლ", "ღამ", "23:00", "05:00", "კრიმინალ", "ნიღაბ", "pg", "დამალვ", "გაქცევ", "შეიძლებ"]
      ],
      singleTriggers: ["green zone", "red zone", "light zone", "sandy shores", "სათამაშო ზონ"],
      boostDocs: ["სათამაშო ზონები", "NG GTA 5 RP პროექტის ოფიციალური წესები"],
      boostHeadings: ["1. green zone", "2. red zone", "2.1.", "2.2.", "2.3.", "1.2.", "1.4."],
      extraTerms: ["green zone", "red zone", "23:00-დან 05:00-მდე", "გეტო"]
    },
    {
      id: "prison_ooc_time",
      label: "ციხისა და შრომის რეალური OOC დროის გამოთვლა (სსკ მუხლი 1)",
      anyGroups: [
        ["ციხ", "სროკ", "პატიმრ", "თავისუფლების აღკვეთ", "შრომ", "განაჩენ"],
        ["წუთ", "წელ", "საათ", "რამდენ", "დრო", "რეალურ", "მაქსიმ", "ooc"]
      ],
      singleTriggers: ["1 წლით თავისუფლების აღკვეთ", "5 წუთი ფაქტობრივი", "30 წუთი", "45 წუთი"],
      boostDocs: ["NG შტატის სისხლის სამართლის კოდექსი"],
      boostHeadings: ["მუხლი 1."],
      extraTerms: ["1 წლით თავისუფლების აღკვეთა", "5 წუთი", "საზოგადოებისთვის სასარგებლო შრომა"]
    },
    {
      id: "detention_rights_miranda",
      label: "დაკავების ვადა (60 წთ), მირანდა, ადვოკატი, დუმილის უფლება და ზარი",
      anyGroups: [
        ["დაკავ", "დამაკავ", "ბორკილ", "წდს", "პროკურორ"],
        ["ვადა", "60", "რამდენ ხან", "უფლებ", "მირანდ", "ადვოკატ", "ზარ", "დარეკვ", "დუმილ", "ჩვენებ", "გირაო"]
      ],
      singleTriggers: ["მირანდას წეს", "სატელეფონო ზარ", "დუმილის უფლებ", "დაკავების ვადა", "გირაო"],
      boostDocs: ["NG შტატის საპროცესო კოდექსი", "NG შტატის კონსტიტუცია"],
      boostHeadings: ["მუხლი 7.", "მუხლი 15.", "მუხლი 16.", "მუხლი 16.1", "მუხლი 29."],
      extraTerms: ["60 წუთ", "მირანდას წესი", "ადვოკატის", "3 წუთამდე"]
    },
    {
      id: "interrogation_rules",
      label: "დაკითხვის წესები (ვერბალური 30 წთ, ძალისმიერი 40 წთ, 10 კითხვა, /do)",
      anyGroups: [
        ["დაკითხ", "დამკითხ", "წამებ", "ამნეზ", "მეხსიერებ", "დეტექტორ"],
        ["წუთ", "კითხვ", "ტყუილ", "სიმართლ", "დო", "/do", "მოკვლ", "სუს", "კრიმინალ", "რამდენ"]
      ],
      singleTriggers: ["ძალისმიერი დაკითხვ", "ვერბალური დაკითხვ", "სიცრუის დეტექტორ", "მეხსიერების დაკარგვ"],
      boostDocs: ["დაკითხვის წესები"],
      boostHeadings: ["1.7.", "1.8.", "2.1.", "3.1.", "3.8.", "4.3."],
      extraTerms: ["10 კითხვა", "30 წუთს", "40 წუთს", "ამნეზი", "/do"]
    },
    {
      id: "weapons_license",
      label: "იარაღის ტარება, ლიცენზია, სამედიცინო ბარათი და სპეცსაშუალებები",
      anyGroups: [
        ["იარაღ", "პისტოლეტ", "შაშხან", "დანა", "კასტეტ", "ტეიზერ", "taser", "ხელბორკილ", "ხელკეტ", "სპეციალურ საშუალ"],
        ["ლიცენზ", "ტარებ", "ბარათ", "სამედიცინ", "სერიულ", "პრეფიქს", "არალეგალ", "სამოქალაქ", "შეიძლებ", "რა მჭირდ"]
      ],
      singleTriggers: ["იარაღის ლიცენზ", "პრეფიქსი a", "არალეგალური იარაღ", "ცივი იარაღ"],
      boostDocs: ["NG შტატის კანონი იარაღის, საბრძოლო მასალისა და სპეციალური საშუალებების ბრუნვის რეგულირების შესახებ"],
      boostHeadings: ["მუხლი 3.", "მუხლი 6.", "მუხლი 7.", "მუხლი 9.", "მუხლი 10.", "მუხლი 15.", "მუხლი 16."],
      extraTerms: ["სამოქალაქო იარაღი", "სამედიცინო ბარათი", "პრეფიქსი a", "სპეციალური საშუალებები"]
    },
    {
      id: "police_ranks_patrol",
      label: "პოლიცია — კადეტი/რიგითი/კაპრალი პატრულირება, წოდებები და დაწინაურება",
      anyGroups: [
        ["პოლიცი", "კადეტ", "რიგით", "კაპრალ", "სერჟანტ", "ოსრკ", "სპრგ", "სსგ", "შუს"],
        ["პატრულ", "მარტო", "მანქან", "რანგ", "დაწინაურ", "წოდებ", "სამხედრო ბილეთ", "შესვლ", "შეიძლებ"]
      ],
      singleTriggers: ["პოლიციის შინაგანაწეს", "პოლიციის დაწინაურებ", "პოლიციის ten-კოდ", "code 0", "10-4", "10-20"],
      boostDocs: ["პოლიციის შინაგანაწესი", "პოლიციის დაწინაურების სისტემა", "პოლიციის ten-კოდები"],
      boostHeadings: ["2.3.", "2.4.1.", "5.22.", "კარი ii", "კარი iii"],
      extraTerms: ["პოლიციის კაპრალ", "სერჟანტ", "პატრულირებაში", "ten-კოდები"]
    },
    {
      id: "bodycam_state_rules",
      label: "სახელმწიფო სტრუქტურები — სხეულის კამერა (ბოდიკამერა), ფორმა და დაწინაურების CD",
      anyGroups: [
        ["ბოდიკამერ", "სხეულის კამერ", "ფორმ", "ჯავშანჟილეტ", "ბრონ", "სახელმწიფო სტრუქტურ"],
        ["ჩართ", "48 საათ", "ცვლის გარეთ", "არასამსახურ", "სამოქალაქო ტანსაცმ", "დაწინაურ", "24 საათ", "cd"]
      ],
      singleTriggers: ["სხეულის კამერა", "ბოდიკამერ", "საკადრო აუდიტ", "ცვლის გარეთ"],
      boostDocs: ["სახელმწიფო ორგანიზაციების ზოგადი წესები", "პოლიციის შინაგანაწესი"],
      boostHeadings: ["1.7.", "1.9.", "1.9.1.", "1.9.2.", "1.11.", "4.8."],
      extraTerms: ["სხეულის კამერა", "48 საათის", "სამუშაო ცვლის", "cd"]
    },
    {
      id: "crime_dresscode_join",
      label: "კრიმინალური ორგანიზაციები (ბანდები, ბაიკერები) — დრეს-კოდი 70%, ნიღაბი, მიღება და ისტორია",
      anyGroups: [
        ["ბანდ", "კრაიმ", "კრიმინალ", "მაფი", "ბაიკერ", "მოტოკლუბ", "ballas", "vagos", "marabunta", "families", "lost", "angels"],
        ["ფერ", "დრეს", "ტანსაცმ", "70%", "ნიღაბ", "მანქან", "მიღებ", "შესვლ", "3 წელ", "რანგ", "გაპარს", "გათავისუფლ", "ალიანს", "ისტორ", "წეს", "არის", "რომელ"]
      ],
      singleTriggers: ["ბანდის ფერ", "70%-ს", "საწყისი რანგების", "გაპარსვა", "the lost mc", "angels of death", "marabunta grande", "ballas", "vagos", "მაფია", "მაფიის"],
      boostDocs: ["კრიმინალური ორგანიზაციების ზოგადი წესები", "კრიმინალური ორგანიზაციების ისტორია", "საოჯახო ორგანიზაციების წესები"],
      boostHeadings: ["1.1.", "1.3.", "1.4.", "1.6.", "2.3.", "2.5.", "2.7."],
      extraTerms: ["70%", "ნიღბით", "3 წელი", "საფრაქციო ავტომობილ", "ბანდები", "ბაიკერები"]
    },
    {
      id: "family_rules",
      label: "საოჯახო ორგანიზაციები — ფერი, ალიანსი, ომები და ბიოგრაფია",
      anyGroups: [
        ["ოჯახ", "საოჯახო"],
        ["ფერ", "ალიანს", "ომ", "შექმნ", "საწყობ", "რესპაუნ", "ტრანსფერ", "ბიოგრაფ", "ორი პერსონაჟ"]
      ],
      singleTriggers: ["ოჯახების ომ", "საოჯახო ორგანიზაცი", "1 ic-ალიანს"],
      boostDocs: ["საოჯახო ორგანიზაციების წესები", "ოჯახების ომის წესები", "პირადი და საოჯახო RP-ბიოგრაფიების წარდგენის, დაწერისა და გაფორმების წესები"],
      boostHeadings: ["1.5.", "1.8.", "1.10.", "1.11."],
      extraTerms: ["საოჯახო ორგანიზაცი", "1 ic-ალიანს", "70%"]
    },
    {
      id: "complaints_evidence",
      label: "საჩივრები, ვიდეო მტკიცებულება (60 წმ / 72 სთ) და სასჯელის გასაჩივრება",
      anyGroups: [
        ["საჩივ", "აპელაც", "გასაჩივრ", "რეპორტ", "ადმინ"],
        ["ვიდეო", "ოტკატ", "სქრინშოტ", "60 წამ", "72 საათ", "ვადა", "მტკიცებულ", "წაშლ", "გაყიდვ"]
      ],
      singleTriggers: ["სქრინშოტების მტკიცებულებ", "72 საათის განმავლობ", "სასჯელის გასაჩივრებ"],
      boostDocs: ["NG GTA 5 RP პროექტის ოფიციალური წესები"],
      boostHeadings: ["15.", "15.4.", "13.6.", "1.10."],
      extraTerms: ["72 საათის", "60 წამი", "სქრინშოტ", "სააპელაციო"]
    },
    {
      id: "economy_twinks_loans",
      label: "ტვინკები, სესხები, OOC-თაღლითობა და ბიზნესის ლიმიტი",
      anyGroups: [
        ["ტვინკ", "მულტი", "სესხ", "ვალ", "თაღლით", "ბიზნეს", "რანგების გაყიდვ", "rmt", "რეალურ ფულ"],
        ["პერსონაჟ", "აქაუნთ", "ფულ", "ქონებ", "გადაცემ", "შეიძლებ", "სასჯელ", "ბან"]
      ],
      singleTriggers: ["აქაუნთების ფერმ", "რამდენი ბიზნეს", "სესხის გაცემ", "ooc-თაღლითობ"],
      boostDocs: ["NG GTA 5 RP პროექტის ოფიციალური წესები"],
      boostHeadings: ["2.5.", "2.6.", "2.7.", "2.23.", "2.25.", "2.27.", "2.28."],
      extraTerms: ["ტვინკ", "სესხ", "ოoc-თაღლითობა", "ბიზნეს"]
    },
    {
      id: "crime_events_wars",
      label: "კრაიმ ივენთები — FZ, მომარაგება, რეიდი, AirDrop, მატარებელი, ჰამერი, გრაფიტი",
      anyGroups: [
        ["fz", "ფზ", "მომარაგებ", "რეიდ", "airdrop", "აირდროპ", "მატარებ", "ჰამერ", "გრაფიტ", "ბენზინგასამართ", "ტერიტორ", "დილერ", "უბნის კონტაქტ"],
        ["წეს", "ომ", "თავდასხმ", "დრო", "რაოდენობ", "იარაღ", "შეიძლებ", "კრაიმ", "გვარდი"]
      ],
      singleTriggers: ["fz-ზე თავდასხმ", "ომი airdrop", "ჰამერების ომ", "ომი მატარებლისთვის", "კრიმინალურ ორგანიზაციებზე რეიდ"],
      boostDocs: [
        "FZ-ზე თავდასხმის წესები (გვარდია)", "მომარაგების წესები", "კრიმინალურ ორგანიზაციებზე რეიდის წესები",
        "ტერიტორიისთვის ომის წესები", "ომი AirDrop-ისთვის", "ომი მატარებლისთვის", "ჰამერების ომი",
        "გრაფიტის ომი", "ომი ბენზინგასამართი სადგურებისთვის", "უბნის კონტაქტები"
      ],
      boostHeadings: [],
      extraTerms: ["ღონისძიებ", "ომის წესები"]
    },
    {
      id: "ssg_sis_sps_ems_news_gov",
      label: "სპეციალური უწყებები — სუს, სსს, სპს, სსდ, გვარდია, NG News, მთავრობა",
      anyGroups: [
        ["სუს", "სსს", "სპს", "სსდ", "გვარდი", "ng news", "მედი", "მთავრობ", "პროკურატ", "სასამართლ", "მოსამართლ", "პრემიერ"],
        ["აკრძალვ", "უფლებ", "დამოუკიდ", "ფარმაკოლ", "წამალ", "ეთერ", "განცხადებ", "არჩევნ", "ხელშეუხებ", "ფიც", "სტაჟირებ", "ბადრაგ", "პოსტ"]
      ],
      singleTriggers: ["სუს-ის ფიც", "სსდ-ის ფარმაკოლოგ", "განცხადებების რედაქტირებ", "ეთერების ჩატარებ", "ხელშეუხებლობ", "პრემიერ-მინისტრის არჩევნ"],
      boostDocs: [],
      boostHeadings: [],
      extraTerms: []
    }
  ];

  function makeTrigrams(str) {
    const s = looseKa(str).replace(/[^ა-ჰa-z0-9]+/g, " ").trim();
    const set = new Set();
    if (s.length < 3) return set;
    for (const word of s.split(" ")) {
      if (word.length < 3) continue;
      for (let i = 0; i <= word.length - 3; i++) {
        set.add(word.slice(i, i + 3));
      }
    }
    return set;
  }

  function tokenize(query) {
    const geo = latinToGeorgian(query);
    const combined = (query + " " + geo).toLowerCase();
    const rawTokens = combined.match(/[ა-ჰa-z0-9.\-]+/g) || [];
    const tokens = [];
    const seen = new Set();

    function addTok(v) {
      if (!v || (v.length < 2 && !/^\d+$/.test(v))) return;
      if (STOP_WORDS.has(v)) return;
      if (!seen.has(v)) {
        seen.add(v);
        tokens.push(v);
      }
    }

    for (const t of rawTokens) {
      if (t.length < 2 && !/^\d+$/.test(t)) continue;
      if (STOP_WORDS.has(t)) continue;
      addTok(t);
      const st = /^[ა-ჰ]+$/.test(t) ? stemKa(t) : t;
      if (st.length >= 3) addTok(st);

      // Exact or prefix concept synonym match (loose Georgian aware)
      const tLoose = looseKa(t);
      for (const [k, vals] of Object.entries(CONCEPT_SYNONYMS)) {
        const kLoose = looseKa(k);
        if (t === k || st === k || (kLoose.length >= 4 && tLoose.startsWith(kLoose))) {
          for (const phrase of vals) {
            for (const pw of phrase.toLowerCase().split(/\s+/)) {
              addTok(pw);
            }
          }
        }
      }
    }
    return tokens;
  }

  function detectIntents(query) {
    const qLow = query.toLowerCase();
    const geoLow = latinToGeorgian(query).toLowerCase();
    const hay = `${qLow} ${geoLow}`;
    const hayLoose = looseKa(hay);

    const matched = [];
    for (const intent of INTENTS) {
      let score = 0;
      for (const trig of intent.singleTriggers || []) {
        const tL = looseKa(trig);
        if (hay.includes(trig.toLowerCase()) || hayLoose.includes(tL)) {
          score += 3;
        }
      }
      if (intent.anyGroups && intent.anyGroups.length === 2) {
        const g1 = intent.anyGroups[0].some((w) => hay.includes(w) || hayLoose.includes(looseKa(w)));
        const g2 = intent.anyGroups[1].some((w) => hay.includes(w) || hayLoose.includes(looseKa(w)));
        if (g1 && g2) score += 4;
      }
      if (score > 0) {
        matched.push({ intent, score });
      }
    }
    matched.sort((a, b) => b.score - a.score);
    return matched.slice(0, 2).map((m) => m.intent);
  }

  function textHasToken(haystack, tok) {
    if (/^[a-z0-9]+$/i.test(tok) && tok.length <= 3) {
      const rx = new RegExp(`(?:^|[^a-z0-9])${tok}(?:$|[^a-z0-9])`, "i");
      return rx.test(haystack);
    }
    return haystack.includes(tok);
  }

  function createEngine(DB) {
    const docById = new Map();
    const chunksByDoc = new Map();
    for (const d of DB.docs) {
      docById.set(d.id, d);
      chunksByDoc.set(d.id, []);
    }

    // Build chunk index + document frequency for IDF weighting
    const df = new Map();
    const indexedChunks = DB.chunks.map((c) => {
      const doc = docById.get(c.docId);
      if (chunksByDoc.has(c.docId)) chunksByDoc.get(c.docId).push(c);

      const headLow = c.heading.toLowerCase();
      const titleLow = doc.title.toLowerCase();
      const textLow = c.text.toLowerCase();
      const headLoose = looseKa(headLow);
      const titleLoose = looseKa(titleLow);
      const textLoose = looseKa(textLow);

      const uniq = new Set((textLow.match(/[ა-ჰa-z0-9]{3,}/g) || []).map((w) => (/^[ა-ჰ]+$/.test(w) ? stemKa(w) : w)));
      for (const u of uniq) {
        df.set(u, (df.get(u) || 0) + 1);
      }

      return {
        ...c,
        docTitle: doc.title,
        docCategory: doc.category,
        docSubcategory: doc.subcategory,
        docUrl: doc.url,
        headLow,
        titleLow,
        textLow,
        headLoose,
        titleLoose,
        textLoose
      };
    });

    const N = Math.max(1, indexedChunks.length);
    function idf(tok) {
      const key = /^[ა-ჰ]+$/.test(tok) ? stemKa(tok) : tok;
      const freq = df.get(key) || df.get(tok) || 1;
      return Math.min(4.2, Math.max(0.8, Math.log((N + 1) / (freq + 1)) * 0.75));
    }

    function detectAdvicePlaybook(query) {
      const playbooks = global.NG_ADVICE_PLAYBOOKS;
      if (!playbooks || !playbooks.length) return null;
      const qLow = query.toLowerCase();
      const geoLow = latinToGeorgian(query).toLowerCase();
      const hay = `${qLow} ${geoLow}`;
      const hayLoose = looseKa(hay);

      // Only trigger situation playbooks when the user asks for action/advice or describes a live situation
      const asksAdvice = /(რა ვკნა|რავკნა|რა ვკნატ|რავკნატ|რა გავაკეტ|როგორ მოვიკც|მირჩი|რჩევ|გავიტაცე|მოვიპარე|დავიჩირ|დავიჩრ|დავაკავე|დამაკავ|დამიჩირ|გამიტაც|მზევლად|მზევალი ვარ|მაზარცვ|მზარცვ|გამიკრაშ|გამეტიშ|მომკლეს|მოვკვდი|დამირგვი|გავდივარ|ვგეგმავ|გვინდა|ყიდვა მინდა|როგორ ვიკიდ|როგორ ავიგ|როგორ დავაკავ|როგორ გავზარცვ|როგორ გავიტაც|როგორ დავცერ|როგორ ჩავატარ)/.test(hayLoose);
      if (!asksAdvice) return null;

      let best = null;
      let bestScore = 0;

      for (const pb of playbooks) {
        let score = 0;
        for (const trig of pb.singleTriggers || []) {
          const tl = looseKa(trig);
          if (hay.includes(trig.toLowerCase()) || hayLoose.includes(tl)) {
            score += 6;
          }
        }
        if (pb.anyGroups && pb.anyGroups.length === 2) {
          const g1 = pb.anyGroups[0].some((w) => hay.includes(w) || hayLoose.includes(looseKa(w)));
          const g2 = pb.anyGroups[1].some((w) => hay.includes(w) || hayLoose.includes(looseKa(w)));
          if (g1 && g2) score += 5;
        }

        // Disambiguate closely related situations cleanly
        if (pb.id === "advice_stole_car" && /(მანკან|ავტო|მოტო)/.test(hayLoose) && /(გავიტაც|გატაც|მოვიპარ|მომსდევ|დევნ)/.test(hayLoose)) {
          score += 4;
        }
        if (pb.id === "advice_caught_criminal" && /(დავიჩირ|დავიჩრ|დავაკავ|ჩავიჩირ|ავიკვან)/.test(hayLoose)) {
          score += 5;
        }
        if (pb.id === "advice_got_arrested" && /(დამაკავ|დამიჩირ|დამადეს)/.test(hayLoose)) {
          score += 5;
        }
        if (pb.id === "advice_got_kidnapped" && /(გამიტაც|მზევლად|მზევალი ვარ)/.test(hayLoose)) {
          score += 5;
        }

        if (score >= 5 && score > bestScore) {
          bestScore = score;
          best = pb;
        }
      }
      return best;
    }

    function search(query, opts = {}) {
      const qClean = (query || "").trim();
      if (!qClean) return { intents: [], tokens: [], results: [], answerText: "", speechText: "", advicePlaybook: null };

      const docHints = opts.docHints || [];
      const advicePlaybook = opts.skipAdvice ? null : detectAdvicePlaybook(qClean);
      const allowedDocTitles = (opts.allowedDocTitles && !advicePlaybook) ? new Set(opts.allowedDocTitles) : null;
      const intents = detectIntents(qClean);

      // Expand tokens with detected intent & advice playbook vocabulary
      let expandedQuery = qClean;
      const boostDocs = new Set(docHints);
      const boostHeadings = [];
      if (advicePlaybook) {
        for (const d of advicePlaybook.boostDocs || []) boostDocs.add(d);
        for (const h of advicePlaybook.boostHeadings || []) boostHeadings.push(h.toLowerCase());
        if (advicePlaybook.searchQuery) expandedQuery += " " + advicePlaybook.searchQuery;
      }
      for (const it of intents) {
        for (const d of it.boostDocs || []) boostDocs.add(d);
        for (const h of it.boostHeadings || []) boostHeadings.push(h.toLowerCase());
        if (it.extraTerms && it.extraTerms.length) {
          expandedQuery += " " + it.extraTerms.join(" ");
        }
      }

      const baseTokens = tokenize(qClean);
      const allTokens = tokenize(expandedQuery);
      const articleNums = (qClean.match(/\b\d+(?:\.\d+)?\b/g) || []);
      const qLow = qClean.toLowerCase();
      const geoLow = latinToGeorgian(qClean).toLowerCase();
      const qLoose = looseKa(qLow + " " + geoLow);

      const looseBaseTokens = [];
      for (const t of baseTokens) {
        const lt = looseKa(t);
        if (lt.length >= 3 && !looseBaseTokens.includes(lt)) looseBaseTokens.push(lt);
      }

      const qTrigrams = makeTrigrams(qClean + " " + geoLow);

      const scored = [];
      for (const ch of indexedChunks) {
        if (allowedDocTitles && !allowedDocTitles.has(ch.docTitle)) continue;

        let score = 0;

        if (qLow.length >= 4 && ch.textLow.includes(qLow)) score += 48;
        if (geoLow && geoLow.length >= 4 && ch.textLow.includes(geoLow)) score += 48;

        // Intent & document hints boost
        const isIntentDoc = boostDocs.has(ch.docTitle);
        if (isIntentDoc) score += 38;
        if (isIntentDoc && boostHeadings.length) {
          for (const bh of boostHeadings) {
            if (ch.headLow.includes(bh)) {
              score += 58;
              break;
            }
          }
        }

        // Exact article number match in heading
        for (const num of articleNums) {
          const numEsc = num.replace(/\./g, "\\.");
          const artRegex = new RegExp(`(?:^|\\s)(?:მუხლი\\s+${numEsc}(?:\\.(?!\\d)|\\s|$)|${numEsc}\\.\\s)`, "i");
          if (artRegex.test(ch.headLow)) {
            score += 145;
          } else if (ch.headLow.includes(num)) {
            score += 32;
          } else if (ch.textLow.includes(num)) {
            score += 10;
          }
        }

        // IDF-weighted base + expanded tokens
        let matchedBase = 0;
        for (const tok of baseTokens) {
          const w = idf(tok);
          const inTitle = textHasToken(ch.titleLow, tok);
          const inHead = textHasToken(ch.headLow, tok);
          const inText = textHasToken(ch.textLow, tok);
          if (inTitle || inHead || inText) matchedBase++;
          if (inTitle) score += 10 * w;
          if (inHead) score += 18 * w;
          if (inText) score += 9 * w;
        }

        // Extra intent-expanded tokens (lighter weight so user's exact words stay dominant)
        for (const tok of allTokens) {
          if (baseTokens.includes(tok)) continue;
          const w = idf(tok);
          if (textHasToken(ch.headLow, tok)) score += 10 * w;
          if (textHasToken(ch.textLow, tok)) score += 5 * w;
        }

        // Loose typo/transliteration fallback match (e.g., "პოლიციისტვის", "iaragi", "გატაცემა")
        for (const lt of looseBaseTokens) {
          const w = idf(lt);
          if (ch.titleLoose.includes(lt)) score += 6 * w;
          if (ch.headLoose.includes(lt)) score += 11 * w;
          if (ch.textLoose.includes(lt)) score += 5 * w;
        }

        if (baseTokens.length >= 2 && matchedBase >= Math.min(3, baseTokens.length)) {
          score += matchedBase * 12;
        }

        // Core rulebook gentle tie-breaker when no specific faction was asked
        if (score > 16 && (ch.docCategory === "კონსტიტუცია" || ch.docCategory === "კოდექსები" || ch.docTitle === "NG GTA 5 RP პროექტის ოფიციალური წესები")) {
          score += 8;
        }

        if (score > 16) {
          scored.push({ chunk: ch, score, matchedBase });
        }
      }

      // Fuzzy character trigram fallback ONLY if standard scoring found nothing (handles heavy typos)
      if (!scored.length && qTrigrams.size >= 3) {
        for (const ch of indexedChunks) {
          if (allowedDocTitles && !allowedDocTitles.has(ch.docTitle)) continue;
          let hits = 0;
          const hay = ch.titleLoose + " " + ch.headLoose + " " + ch.textLoose.slice(0, 600);
          for (const tri of qTrigrams) {
            if (hay.includes(tri)) hits++;
          }
          const ratio = hits / qTrigrams.size;
          if (ratio >= 0.48) {
            scored.push({ chunk: ch, score: ratio * 45, matchedBase: 1 });
          }
        }
      }

      scored.sort((a, b) => b.score - a.score);
      if (!scored.length) {
        return {
          intents,
          tokens: baseTokens,
          results: [],
          simpleSummary: "",
          simpleBullets: [],
          simpleSpeech: "",
          answerText: "",
          speechText: "",
          matchedDoc: null
        };
      }

      const topScore = scored[0].score;
      const minKeep = topScore >= 55 ? topScore * 0.42 : 16;

      const results = [];
      const seen = new Set();
      for (const s of scored) {
        if (s.score < minKeep) break;
        if (seen.has(s.chunk.id)) continue;
        seen.add(s.chunk.id);
        results.push(s.chunk);
        if (results.length >= 6) break;
      }

      if (advicePlaybook) {
        return {
          intents,
          tokens: baseTokens,
          results,
          matchedDoc: null,
          advicePlaybook,
          simpleSummary: advicePlaybook.summary,
          simpleBullets: advicePlaybook.bullets,
          simpleSpeech: advicePlaybook.speech,
          answerText: advicePlaybook.summary + "\n• " + advicePlaybook.bullets.join("\n• "),
          speechText: advicePlaybook.speech
        };
      }

      const matchedDoc = findWholeDocMatch(qClean, baseTokens, articleNums, allowedDocTitles);
      const composed = composeGroundedAnswer(qClean, intents, results, articleNums, matchedDoc);
      return {
        intents,
        tokens: baseTokens,
        results,
        matchedDoc,
        advicePlaybook: null,
        ...composed
      };
    }

    // Detect if the user is asking generally about a whole document/code/charter
    function findWholeDocMatch(query, baseTokens, articleNums, allowedDocTitles) {
      if (articleNums && articleNums.length > 0) return null;
      if (baseTokens.length === 0 || baseTokens.length > 6) return null;
      const qL = looseKa(query + " " + latinToGeorgian(query));
      // If user asks a narrow yes/no/how-much operational question, prefer specific clause simplification
      if (/(შეიზლებ|მოსულა|რამდენ|გამაჩერ|გადმოვიდ|გადავიდ|მაგინ|მოვკლ|სასჯელ|ჯარიმ|წუთ|კაცი|გამოსასყიდ|მარტო)/.test(qL)) {
        return null;
      }

      let bestDoc = null;
      let bestRatio = 0;
      for (const doc of DB.docs) {
        if (allowedDocTitles && !allowedDocTitles.has(doc.title)) continue;
        const tClean = doc.title
          .replace(/^NG შტატის\s*/i, "")
          .replace(/^NG GTA 5 RP\s*/i, "")
          .replace(/^NG პროექტის\s*/i, "");
        const tLoose = looseKa(tClean);
        const titleWords = (tLoose.match(/[ა-ჰa-z0-9]{3,}/g) || []).filter((w) => !STOP_WORDS.has(w) && w !== "შესახებ" && w !== "წესები" && w !== "კანონი");
        if (!titleWords.length) continue;

        let hits = 0;
        for (const tw of titleWords) {
          const st = /^[ა-ჰ]+$/.test(tw) ? stemKa(tw) : tw;
          if (qL.includes(tw) || (st.length >= 4 && qL.includes(st))) hits++;
        }
        const ratio = hits / titleWords.length;
        // Require strong title coverage
        if (hits >= 1 && ratio >= 0.72 && ratio > bestRatio) {
          bestRatio = ratio;
          bestDoc = doc;
        }
      }
      return bestDoc;
    }

    // Turn complex official legal prose into crisp, short, plain spoken Georgian sentences
    function simplifyLegalSnippet(rawText, maxChars = 260) {
      if (!rawText) return "";
      let s = rawText.replace(/\r?\n+/g, " ");
      // Remove double-paren OOC boilerplate unless short/numeric
      s = s.replace(/\(\([^)]{60,}\)\)/g, "");
      s = s.replace(/\(\(([^)]{1,60})\)\)/g, " ($1) ");
      // Remove bureaucratic parentheticals like "(შემდგომში — ...)" or long legal cross-references
      s = s.replace(/\([^)]*(?:შემდგომში|შესაბამისად|გათვალისწინებული|მუხლის|პუნქტის)[^)]*\)/gi, "");
      // Trim leading article/point numbering repetition ("1.9. ", "მუხლი 5. ")
      s = s.replace(/^\s*(?:მუხლი\s+\d+(?:\.\d+)?\.?\s*|\d+(?:\.\d+)+\.?\s*)/i, "");
      // Clean boilerplate openings
      s = s.replace(/(?:წინამდებარე კანონის|წინამდებარე კოდექსის|ამ კანონის|ამ კოდექსის)\s+(?:მიზნებისთვის|მიზნებისათვის|მოქმედების ფარგლებში),?\s*/gi, "");
      s = s.replace(/\s+/g, " ").trim();

      // Pull explicit penalty line if present so it isn't lost
      let penalty = "";
      const penMatch = rawText.match(/(?:სასჯელი|სანქცია)\s*:\s*([^\n.]+)/i);
      if (penMatch) {
        penalty = `სასჯელი: ${penMatch[1].trim()}.`;
      }

      // Split into sentences and keep 1-2 crisp core sentences within maxChars
      const parts = s.split(/(?<=[.!?])\s+/).filter((p) => p.trim().length > 4);
      let out = "";
      for (const p of parts) {
        if (!out) {
          out = p;
        } else if (out.length + p.length + 1 <= maxChars) {
          out += " " + p;
        } else {
          break;
        }
      }
      if (!out) out = s;
      if (out.length > maxChars) {
        const cut = out.slice(0, maxChars);
        const lastStop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("; "), cut.lastIndexOf(", "));
        out = (lastStop > maxChars * 0.55 ? cut.slice(0, lastStop) : cut).trim() + ".";
      }
      if (penalty && !out.includes("სასჯელი")) {
        out = out.replace(/\.+$/, "") + ". " + penalty;
      }
      return out.trim();
    }

    // Compose a simplified plain-Georgian answer for voice + keep full verbatim clauses for "კონკრეტიკა"
    function composeGroundedAnswer(query, intents, results, articleNums, matchedDoc) {
      if (!results.length) {
        return { simpleSummary: "", simpleBullets: [], simpleSpeech: "", answerText: "", speechText: "" };
      }
      const qL = looseKa(query + " " + latinToGeorgian(query));
      const asksPermission = /(შეიზლებ|სეიზლებ|მოსულა|დასასვებ|მაკვს უპლებ|სემიზლია|გადმოვიდ|გადავიდ|მოვკლ|გავიდ)/.test(qL);
      const asksPunishment = /(სასჯელ|რა მომივა|რამდენი ცუტ|რამდენი დგე|ჯარიმ|დემორგან|ვარნ|ვორნ|ბან)/.test(qL);
      const asksPrisonCalc = /(ციხ|სროკ|პატიმრ|ცლიან|ცელ)/.test(qL) && /(\d+)/.test(query) && intents.some((i) => i.id === "prison_ooc_time");
      const hasArticleNum = articleNums && articleNums.length > 0;

      const primary = results[0];
      const primaryText = primary.text.replace(/\s+/g, " ").trim();

      let mafiaNote = "";
      let mafiaSpeech = "";
      if (/მაფი|მაპი/.test(qL)) {
        mafiaNote = "NG Georgia-ს ოფიციალურ ბაზაში ცალკე ფრაქცია „მაფია“ არ არის — კრიმინალს წარმოადგენენ 4 ბანდა (The Families, Ballas, Vagos, Marabunta Grande), 2 ბაიკერული კლუბი (The Lost MC, Angels of Death) და კრიმინალური შტოს საოჯახო ორგანიზაციები.";
        mafiaSpeech = "ოფიციალური ბაზის მიხედვით, NG ჯორჯიაზე ცალკე ფრაქცია მაფია არ არსებობს — კრიმინალურ სამყაროს წარმოადგენენ ბანდები, ბაიკერული კლუბები და საოჯახო ორგანიზაციები. ";
      }

      // 1. Exact OOC prison time calculator
      if (asksPrisonCalc) {
        const m = query.match(/\b(\d+)\s*(?:წელ|წლი|ცელ|ცლი)/i) || query.match(/\b(\d+)\b/);
        if (m) {
          const yrs = Number(m[1]);
          if (yrs >= 1 && yrs <= 9) {
            const mins = yrs * 5;
            const simpleSummary = `⏱️ ${yrs} წელი ციხე = რეალური დროის ${mins} წუთი.`;
            const simpleBullets = [
              "სისხლის სამართლის კოდექსის 1-ლი მუხლით, 1 წელი პატიმრობა უდრის 5 რეალურ წუთს.",
              "მაქსიმალური პატიმრობა ერთ დანაშაულზეა 6 წელი (30 წუთი), განსაკუთრებით მძიმეზე — 9 წელი (45 წუთი).",
              "20 საათი საზოგადოებისთვის სასარგებლო შრომა უდრის 5 წუთს."
            ];
            const simpleSpeech = `მარტივად რომ გითხრა, ${yrs} წელი პატიმრობა უდრის რეალური დროის ${mins} წუთს. კოდექსით ერთი წელი ხუთი წუთია, მაქსიმუმი ჩვეულებრივ დანაშაულზე 30 წუთია, განსაკუთრებით მძიმეზე კი 45 წუთი.`;
            return { simpleSummary, simpleBullets, simpleSpeech, answerText: simpleSummary + "\n• " + simpleBullets.join("\n• "), speechText: simpleSpeech };
          }
        }
      }

      // 2. Whole-document overview query OR top match is just a title/preamble chunk
      //    -> use hand-crafted simplified summary from simplified_data.js
      const isTitleOnlyChunk =
        /^(ზოგადი ინფორმაცია|შესავალი|პრეამბულა|ზოგადი დებულებ)/i.test(primary.heading) ||
        (/^NG შტატი\s+/i.test(primaryText) && primaryText.length < 220);
      const effectiveOverviewDoc =
        matchedDoc ||
        (!hasArticleNum && isTitleOnlyChunk ? docById.get(primary.docId) : null);

      if (effectiveOverviewDoc && typeof global.getNGSimplifiedDoc === "function") {
        const simp = global.getNGSimplifiedDoc(effectiveOverviewDoc);
        const simpleSummary = (mafiaNote ? `ℹ️ ${mafiaNote}\n\n` : "") + simp.summary;
        const simpleBullets = simp.bullets || [];
        const simpleSpeech = mafiaSpeech + simp.spoken;
        return {
          simpleSummary,
          simpleBullets,
          simpleSpeech,
          answerText: simpleSummary + (simpleBullets.length ? "\n• " + simpleBullets.join("\n• ") : ""),
          speechText: simpleSpeech
        };
      }

      // 2b. Dedicated Mafia query -> present honest note + simplified Family & Crime summary
      if (mafiaNote && typeof global.getNGSimplifiedDoc === "function") {
        const famDoc = DB.docs.find((d) => d.title === "საოჯახო ორგანიზაციების წესები");
        const crimeDoc = DB.docs.find((d) => d.title === "კრიმინალური ორგანიზაციების ზოგადი წესები");
        const bullets = [];
        if (famDoc) {
          const fs = global.getNGSimplifiedDoc(famDoc);
          bullets.push(`ოჯახები (მაფიის ტიპის კრაიმი): ${fs.summary}`);
          if (fs.bullets[0]) bullets.push(fs.bullets[0]);
        }
        if (crimeDoc) {
          const cs = global.getNGSimplifiedDoc(crimeDoc);
          bullets.push(`ბანდები და ბაიკერები: ${cs.summary}`);
          if (cs.bullets[0]) bullets.push(cs.bullets[0]);
        }
        const simpleSpeech = `${mafiaSpeech} ${bullets.join(" ")}`;
        return {
          simpleSummary: `ℹ️ ${mafiaNote}`,
          simpleBullets: bullets,
          simpleSpeech,
          answerText: `ℹ️ ${mafiaNote}\n• ${bullets.join("\n• ")}`,
          speechText: simpleSpeech
        };
      }

      // 3. Narrow conversational intent with verified plain-Georgian explanation
      const topIntent = intents && intents.length ? intents[0] : null;
      if (
        !hasArticleNum &&
        topIntent &&
        topIntent.simpleExplain &&
        topIntent.boostDocs &&
        topIntent.boostDocs.includes(primary.docTitle) &&
        !/(mdm|dm-car|tk|sk|ck|მძიმე|სპეციალ)/.test(qL)
      ) {
        const simpleSummary = (mafiaNote ? mafiaNote + "\n\n" : "") + topIntent.simpleExplain.summary;
        const simpleBullets = topIntent.simpleExplain.bullets || [];
        const simpleSpeech = `${mafiaSpeech}${topIntent.simpleExplain.summary} ${simpleBullets.join(" ")}`;
        return {
          simpleSummary,
          simpleBullets,
          simpleSpeech,
          answerText: simpleSummary + (simpleBullets.length ? "\n• " + simpleBullets.join("\n• ") : ""),
          speechText: simpleSpeech
        };
      }

      // 4. Dynamic plain-Georgian simplification of exact matched official clauses
      let verdictPrefix = "";
      let verdictSpeech = "";
      const asksGenericAdvice = /(რა ვკნა|რავკნა|რა გავაკეტ|როგორ მოვიკც|მირჩი|რჩევ)/.test(qL);
      if (asksPermission) {
        const headWindow = primaryText.slice(0, 320);
        if (/(კატეგორიულად აკრძალულია|აკრძალულია|ეკრძალება|დაუშვებელია)/.test(headWindow)) {
          verdictPrefix = "❌ არა — წესით ეს აკრძალულია. ";
          verdictSpeech = "არა, წესით ეს აკრძალულია. ";
        } else if (/(ნებადართულია|დაშვებულია|უფლება აქვს|უფლება აქვთ)/.test(headWindow)) {
          verdictPrefix = "✅ დიახ — დასაშვებია ამ პირობით: ";
          verdictSpeech = "დიახ, ეს დასაშვებია შემდეგი პირობით. ";
        }
      } else if (asksGenericAdvice) {
        verdictPrefix = "🧭 რჩევა ოფიციალური წესების მიხედვით: ";
        verdictSpeech = "ოფიციალური წესების მიხედვით ასე მოიქეცი: ";
      }

      const firstSimple = simplifyLegalSnippet(primary.text, 250);
      const simpleSummary = (mafiaNote ? `ℹ️ ${mafiaNote}\n\n` : "") + verdictPrefix + firstSimple;

      const simpleBullets = [];
      const seenSimple = new Set([firstSimple.slice(0, 60)]);
      for (let i = 1; i < Math.min(results.length, 3); i++) {
        const ch = results[i];
        let s = simplifyLegalSnippet(ch.text, 190);
        if (asksPunishment && !s.includes("სასჯელი")) {
          const pen = ch.text.match(/სასჯელი\s*:\s*([^\n.]+)/i);
          if (pen) s += ` სასჯელი: ${pen[1].trim()}.`;
        }
        const key = s.slice(0, 60);
        if (s && !seenSimple.has(key)) {
          seenSimple.add(key);
          simpleBullets.push(`${ch.docTitle}: ${s}`);
        }
      }

      // Add explicit source hint in bullets if only 1 hit
      if (!simpleBullets.length) {
        simpleBullets.push(`წყარო: ${primary.docTitle} (${primary.heading}). ზუსტი მუხლის სანახავად დააჭირე „კონკრეტიკის ნახვა“.`);
      }

      const speechExtra = results.length > 1 && results[1]
        ? " დამატებით: " + simplifyLegalSnippet(results[1].text, 170)
        : "";
      const simpleSpeech = `${mafiaSpeech}${verdictSpeech}${firstSimple}${speechExtra}`;

      return {
        simpleSummary,
        simpleBullets,
        simpleSpeech,
        answerText: simpleSummary + (simpleBullets.length ? "\n• " + simpleBullets.join("\n• ") : ""),
        speechText: simpleSpeech
      };
    }

    return {
      docById,
      chunksByDoc,
      tokenize,
      looseKa,
      latinToGeorgian,
      detectIntents,
      simplifyLegalSnippet,
      search
    };
  }

  global.createNGSearchEngine = createEngine;
})(window);
