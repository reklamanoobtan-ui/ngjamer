(function (global) {
  "use strict";

  const SHINAURI_MENUS = [
    {
      id: "all",
      icon: "🌐",
      shortName: "მთავარი",
      name: "Shinauri MMORPG — ყველა კატეგორია (15 გაიდი)",
      subtitle: "IP: Shinauri.online (Java 1.20.4) · კლასები, სამჭედლო, რუნები, ტელეფონით თამაში, რეიდ ბოსები და წესები",
      overviewSpeech:
        "კეთილი იყოს შენი მობრძანება Shinauri MMORPG-ის ვიკი ბოტში! სერვერის IP არის Shinauri წერტილი online, ვერსია Java 1.20.4. აქ იპოვი ყველა ოფიციალურ გაიდს: კლასებს და მათ 15 დონიან მოთხოვნებს, სამჭედლოს და ელიასის რუნებს, ტელეფონით შემოსვლას, Ender Dragon-ს, Boss Kaldor-ს, ფილდ ბოსებს და სერვერის წესებს.",
      examples: [
        "რა არის სერვერის IP და ვერსია?",
        "როგორ გავხსნა კლასი და რა ღირს შეცვლა?",
        "რაინდის სკილები და ოქროს წესი?",
        "როგორ მოვკლათ Ender Dragon?",
        "+15 ნივთს რამდენი რუნა ეტევა?",
        "ტელეფონით როგორ შემოვიდე სერვერზე?"
      ],
      quickCards: [
        {
          icon: "🌐",
          tag: "დაწყება",
          title: "IP, ვერსია და შესვლა (PC & მობილური)",
          desc: "Shinauri.online · Java 1.20.4 · PojavLauncher",
          searchQuery: "სერვერის IP ვერსია Java 1.20.4 Shinauri.online",
          docHints: [
            "🌐 სერვერის ინფორმაცია (IP, ვერსია და შესვლა)",
            "📱 როგორ ვითამაშოთ ტელეფონით (PojavLauncher)"
          ],
          speech:
            "სერვერის IP მისამართია Shinauri წერტილი online, ვერსია Minecraft Java Edition 1.20.4. კომპიუტერზე შედიხარ Multiplayer-ში და ამატებ Shinauri წერტილი online. ტელეფონით სათამაშოდ ჩამოტვირთე PojavLauncher, აირჩიე Release 1.20.4, 4 გიგაბაიტიან ტელეფონზე მიუთითე 1500-დან 2000 მეგაბაიტამდე RAM, ხოლო შემოსვლისას ჩაწერე register პაროლი."
        },
        {
          icon: "📜",
          tag: "კლასები",
          title: "კლასის გახსნა (15+15+15) & შეცვლა",
          desc: "3 სკილი 15 LVL · პირველი უფასო · შეცვლა $100,000",
          searchQuery: "კლასების პროგრესია 15 LVL გახსნა შეცვლა 100000",
          docHints: ["📜 კლასების პროგრესიისა და გადარჩევის სისტემა (15+15+15)"],
          speech:
            "თავიდან ყველა იწყებს მოგზაურად. ნებისმიერი კლასის გასახსნელად მისი 3 თემატური AuraSkills სკილი უნდა აიყვანო 15 დონეზე და ჩაწერო /class. პირველი არჩევანი სრულიად უფასოა, ხოლო კლასის შეცვლა ღირს 100 ათასი დოლარი, აქვს 3-დღიანი გაგრილება და ახალი კლასის 15 დონიანი სკილებიც საჭიროა."
        },
        {
          icon: "⚒️",
          tag: "გაძლიერება",
          title: "სამჭედლო (/upgrade), რუნები (/elias) & 100% Pity",
          desc: "+1..+5 უფასო · რუნები +10-დან · 20 ესენცია = 100%",
          searchQuery: "სამჭედლო upgrade ელიასი elias რუნები ენერგია ესენცია",
          docHints: ["⚒️ სამჭედლო, ელიასი, რუნები & Upgrade Energy"],
          speech:
            "ვულკანის სამჭედლოში /upgrade-ით +1-დან +5-მდე გაძლიერება სრულიად უფასოა. Normal Scroll მარცხზე დონეს არ აგდებს, Crumpled კი 90 პროცენტით იაფია მაგრამ 1 დონეს აგდებს. რუნები ელიასთან ჯდება +10 დონიდან და მაქსიმალური ტევადობაა ნივთის დონეს მინუს 9. 20 სამჭედლოს ესენცია ავსებს 100 პროცენტიან გარანტიას."
        },
        {
          icon: "🐉",
          tag: "რეიდ ბოსი",
          title: "Ender Dragon — 14 კრისტალი & $50M ჯილდო",
          desc: "250,000 HP · 7-დღიანი რესპაუნი · 522 Loot სლოტი",
          searchQuery: "Ender Dragon 250000 კრისტალი 45000000 5000000",
          docHints: ["🐉 Ender Dragon — End World Raid Boss & Loot Table (522 სლოტი)"],
          speech:
            "Ender Dragon-ს აქვს 250 ათასი HP და ცოცხლდება 7 დღეში ერთხელ. End-ში პორტალი თავად უნდა ააწყო. 14 კრისტალი დაამტვრიე ზუსტად მაშინ, როცა თეთრი სხივით დრაკონზეა მიბმული — ასე მიაყენებ 2500 True ზიანს და შეაჩერებ მის 500 HP წამში აღდგენას. ბოლო დარტყმა იღებს 45 მილიონ დოლარს, ხოლო 10 ათასზე მეტი ზიანისთვის ყველა მონაწილე იღებს 5 მილიონს."
        }
      ],
      tiers: [
        {
          level: 1,
          label: "🔴 პრიორიტეტი 1 — დაწყება, წესები და პროგრესია",
          items: [
            { title: "🌐 სერვერის ინფორმაცია (IP, ვერსია და შესვლა)", note: "Shinauri.online, Java 1.20.4, 24/7 MMORPG Survival" },
            { title: "📜 სერვერის ოფიციალური წესები", note: "ჩეთები/X-Ray, რეკლამა, გრიფინგი, დაშვებული მოდები" },
            { title: "📜 კლასების პროგრესიისა და გადარჩევის სისტემა (15+15+15)", note: "ყველა 8 კლასის მოთხოვნები, $100k შეცვლა, 72სთ CD" },
            { title: "⚒️ სამჭედლო, ელიასი, რუნები & Upgrade Energy", note: "/upgrade შანსები, /elias რუნები, 100% Pity ესენცია" }
          ]
        },
        {
          level: 2,
          label: "🟡 პრიორიტეტი 2 — კლასები & მობილური გაიდი",
          items: [
            { title: "⚔️ რაინდი (Knight) — „Iron Vanguard“", note: "32 HP, ცალი ხმალი, 8წმ უკვდავება, ფარის მტვრევა" },
            { title: "⚔️ დუელისტი (Duelist) — „Blade Dancer“", note: "30 HP, ორი ხმალი, 4.5X ზიანი, Parry & Grand Duel" },
            { title: "🛡️ მცველი (Tank)", note: "30 HP, ფარი+ხმალი, Aegis ბლოკი, 2X Reflect, Taunt" },
            { title: "🏹 მშვილდოსანი (Archer)", note: "+25% ისრის ზიანი, 5წმ სტელსი, ყინულის ისარი, 2X Mark" },
            { title: "🕯️ მკურნალი (Healer) 2.0 — „Holy Lifesaver“", note: "სანთელი, წმინდა ჰილი, Death Ward & გაცოცხლება" },
            { title: "🎺 მხარდამჭერი (Buffer) — ომის მბრძანებელი", note: "რქა + 16-ფერიანი 30წთ ბანერები, +45% Armor Sunder" },
            { title: "📱 როგორ ვითამაშოთ ტელეფონით (PojavLauncher)", note: "Android/iOS, RAM ოპტიმიზაცია, კონტროლები" }
          ]
        },
        {
          level: 3,
          label: "🟢 პრიორიტეტი 3 — ბოსები და დანჯენები",
          items: [
            { title: "🐉 Ender Dragon — End World Raid Boss & Loot Table (522 სლოტი)", note: "250k HP, 14 კრისტალი, $50M ჯილდო, 100 Shulker Box" },
            { title: "🏰 დაწყევლილი სასახლე & Boss Kaldor (Raid Dungeon)", note: "10k HP, 4 Abyss Key, $1M Last Hit Bounty" },
            { title: "🏹 King Skeleton — ჩონჩხცხენის მხედარი (Field Boss)", note: "2k HP, 2 ფაზა (ჯერ ცხენი!), 50 ბლოკი Leash" },
            { title: "🧟 King of Zombies — დაუმარცხებელი ტირანი (Field Boss)", note: "2k HP, 100 DEF, ფარის ბლოკი, Anti-Pillar" }
          ]
        }
      ]
    },
    {
      id: "melee",
      icon: "⚔️",
      shortName: "ახლო კლასები",
      name: "ახლო ბრძოლის კლასები — რაინდი, დუელისტი & ტანკი",
      subtitle: "ფრონტის ხაზის მეომრები: იარაღის წესები, პასივები, კომბოები და ულტიმეიტები",
      overviewSpeech:
        "ახლო ბრძოლაში 3 მთავარი კლასია: რაინდს აქვს 32 HP და 8-წამიანი უკვდავება, მაგრამ მეორე ხელი სრულიად ცარიელი უნდა ჰქონდეს; დუელისტი ორი ხმლით იბრძვის და 4.5-ჯერად ზიანამდე ადის; მცველს ანუ ტანკს აქვს 30 HP, ფარის 25 პროცენტიანი ბლოკი, 2X არეკვლა და აგროს მიზიდვა, თუმცა ნაჯახი აკრძალულია.",
      examples: [
        "რაინდის ოქროს წესი და სკილები?",
        "დუელისტის საუკეთესო კომბო რა არის?",
        "ტანკზე ნაჯახის გამოყენება შეიძლება?",
        "რა სკილები სჭირდება რაინდის გახსნას?"
      ],
      quickCards: [
        {
          icon: "⚔️",
          tag: "Knight",
          title: "რაინდი (Iron Vanguard) — 32 HP",
          desc: "ცალი ხმალი (Offhand ცარიელი!) · ფარის გათიშვა · 8წმ 0 DMG",
          searchQuery: "რაინდი Knight Iron Vanguard Single Blade Undying Will",
          docHints: ["⚔️ რაინდი (Knight) — „Iron Vanguard“"],
          speech:
            "რაინდს აქვს 32 HP და მისი მთავარი წესია მეორე ხელი იყოს სრულიად ცარიელი — არანაირი ფარი ან ტოტემი. იერიშით აშეშებს მტერს, Sunder Cleave-ით 5 წამით თიშავს მტრის ფარს და ტანკის Aegis ბლოკს, ხოლო ულტიმეიტი Undying Will 8 წამით აძლევს 100 პროცენტიან უკვდავებას."
        },
        {
          icon: "🗡️",
          tag: "Duelist",
          title: "დუელისტი (Blade Dancer) — 4.5X DMG",
          desc: "ორი ხმალი · Momentum 3X · Parry & Riposte · Grand Duel",
          searchQuery: "დუელისტი Duelist Momentum Parry Riposte Grand Duel",
          docHints: ["⚔️ დუელისტი (Duelist) — „Blade Dancer“"],
          speech:
            "დუელისტს ორივე ხელში ხმალი უნდა ეჭიროს. 10 დარტყმაზე Momentum გაძლევს მუდმივ სამმაგ ზიანს, დაბალ HP-ზე Adrenaline-თან ერთად კი 4.5-ჯერად ზიანს. Shift+F-ით ჩაკეტე მტერი დუელის რინგში, F-ით ჩართე 25 პროცენტიანი Lifesteal და Parry-თ დაბლოკე კონტრშეტევა."
        },
        {
          icon: "🛡️",
          tag: "Tank",
          title: "მცველი (Tank) — აგრო & 2X Reflect",
          desc: "ხმალი + ფარი (ნაჯახი აკრძალულია!) · Aegis 25% · Taunt",
          searchQuery: "მცველი Tank Iron Fortress Aegis Taunt Hook Bind",
          docHints: ["🛡️ მცველი (Tank)"],
          speech:
            "მცველს აქვს 30 HP და დაშვებულია მხოლოდ ხმალი და ფარი — ნაჯახი დაბლოკილია. ფარის ჭერისას აქვს 25 პროცენტიანი სრული ბლოკი. Iron Fortress 10 წამით ამცირებს ზიანს 60 პროცენტით და 2-ჯერად ზიანს უბრუნებს მტერს, Taunt კი ყველა მონსტრის აგრესიას თავისკენ იზიდავს."
        }
      ],
      tiers: [
        {
          level: 1,
          label: "🔴 ფრონტის ხაზის კლასები",
          items: [
            { title: "⚔️ რაინდი (Knight) — „Iron Vanguard“", note: "Fighting 15 + Defense 15 + Mining 15 · ცალი ხმალი" },
            { title: "⚔️ დუელისტი (Duelist) — „Blade Dancer“", note: "Fighting 15 + Agility 15 + Defense 15 · ორი ხმალი" },
            { title: "🛡️ მცველი (Tank)", note: "Defense 15 + Mining 15 + Fighting 15 · ხმალი + ფარი" }
          ]
        },
        {
          level: 2,
          label: "🟡 გახსნისა და შეცვლის წესები",
          items: [
            { title: "📜 კლასების პროგრესიისა და გადარჩევის სისტემა (15+15+15)", note: "პირველი უფასო, შეცვლა $100,000 + 3 დღე" }
          ]
        }
      ]
    },
    {
      id: "support",
      icon: "🏹",
      shortName: "შორი & Support",
      name: "მშვილდოსანი, მკურნალი 2.0 & მხარდამჭერი (Buffer)",
      subtitle: "დისტანციური ზიანი, წმინდა განკურნება, გაცოცხლება და 16-ფერიანი 30-წუთიანი რელიქვია-ბაფები",
      overviewSpeech:
        "დისტანციურ და საპორტ როლებში გვაყავს 3 უმძლავრესი კლასი: მშვილდოსანი +25 პროცენტიანი ზიანით, სტელსითა და ორმაგი ნიშნით; მკურნალი 2.0 სანთლით, რომელიც 100 პროცენტით კურნავს გუნდს, იცავს სიკვდილისგან და 50 ალქიმიაზე მკვდარ მეგობარსაც აცოცხლებს; და მხარდამჭერი ანუ Buffer, რომელიც 16-ფერიანი ბანერებით 30-წუთიან ბაფებს აძლევს მთელ გუნდს.",
      examples: [
        "როგორ მუშაობს Buffer-ის 16 ბანერი და 6-ბაფის ლიმიტი?",
        "მკურნალს მეგობრის გაცოცხლება როგორ შეუძლია?",
        "მშვილდოსნის ისრების წვიმა Infinity-ზეც ხარჯავს ისრებს?",
        "რა სკილები სჭირდება მაგს და მკვლელს?"
      ],
      quickCards: [
        {
          icon: "🏹",
          tag: "Archer",
          title: "მშვილდოსანი (Archer) — სტელსი & 2X Mark",
          desc: "+25% ზიანი · 5წმ სრული უჩინარობა · 10 ისრის ზალპი",
          searchQuery: "მშვილდოსანი Archer Wind Step Frost Arrow Volley Hunter Mark",
          docHints: ["🏹 მშვილდოსანი (Archer)"],
          speech:
            "მშვილდოსანი იყენებს მხოლოდ მშვილდს და მუდმივად აქვს +25 პროცენტი ზიანი და +10 პროცენტი სისწრაფე. Wind Step გაძლევს 5-წამიან სრულ სტელსს. მკვლელი კომბოა Shift+F-ით Hunter's Mark და შემდეგ Frost Arrow ან Arrow Volley ორმაგი ზიანისთვის. გახსოვდეს, Arrow Volley Infinity მშვილდზეც ხარჯავს 20 ისარს."
        },
        {
          icon: "🕯️",
          tag: "Healer 2.0",
          title: "მკურნალი 2.0 — Death Ward & გაცოცხლება",
          desc: "Offhand სანთელი · 100% Full HP · Alchemy 50+ გაცოცხლება",
          searchQuery: "მკურნალი Healer სანთელი Divine Miracle Death Ward გაცოცხლება",
          docHints: ["🕯️ მკურნალი (Healer) 2.0 — „Holy Lifesaver“"],
          speech:
            "მკურნალის სკილები მუშაობს მხოლოდ მარცხენა ხელში სანთლით. ულტიმეიტი ღვთიური სასწაული 20 ბლოკში ყველა მოკავშირეს უვსებს 100 პროცენტ სიცოცხლეს და 5 წამით იცავს სიკვდილისგან. თუ ალქიმია გაქვს 50 დონეზე და მარჯვენა ხელში გიჭირავს დაღუპული მეგობრის თავი, ულტით მას მყისიერად გააცოცხლებ!"
        },
        {
          icon: "🎺",
          tag: "Buffer",
          title: "მხარდამჭერი (Buffer) — 16 ბანერი & War Aura",
          desc: "რქა vs ბანერი · 30წთ ბაფები · მაქს. 6 ბაფი (FIFO)",
          searchQuery: "მხარდამჭერი Buffer ბანერი რელიქვია Goat Horn FIFO",
          docHints: ["🎺 მხარდამჭერი (Buffer) — ომის მბრძანებელი"],
          speech:
            "ბაფერს აქვს ორი რეჟიმი: მარცხენა ხელში რქით გუნდს აძლევს +5 DMG, +10 Armor და +10 HP, ხოლო ბანერით 5-ჯერად მანის რეგენერაციას. 16-ფერიანი რიტუალური რელიქვიები მოქმედებს 30 წუთი, აქვს 50 მუხტი და ერთ მოთამაშეზე ეტევა მაქსიმუმ 6 ბაფი — მე-7 ბაფი შლის უძველესს."
        }
      ],
      tiers: [
        {
          level: 1,
          label: "🔴 დისტანციური და Support კლასები",
          items: [
            { title: "🏹 მშვილდოსანი (Archer)", note: "Archery 15 + Agility 15 + Foraging 15" },
            { title: "🕯️ მკურნალი (Healer) 2.0 — „Holy Lifesaver“", note: "Alchemy 15 + Farming 15 + Enchanting 15" },
            { title: "🎺 მხარდამჭერი (Buffer) — ომის მბრძანებელი", note: "Foraging 15 + Enchanting 15 + Farming 15" }
          ]
        },
        {
          level: 2,
          label: "🟡 კლასების სისტემა (მაგი & მკვლელი მოთხოვნებიც)",
          items: [
            { title: "📜 კლასების პროგრესიისა და გადარჩევის სისტემა (15+15+15)", note: "მაგი (Enchanting+Alchemy+Mining) & მკვლელი (Agility+Fighting+Alchemy)" }
          ]
        }
      ]
    },
    {
      id: "guides",
      icon: "⚒️",
      shortName: "სამჭედლო & გაიდები",
      name: "სამჭედლო (/upgrade), რუნები (/elias) & ტელეფონით თამაში",
      subtitle: "გაძლიერების შანსები, Crumpled vs Normal, 100% Upgrade Energy, Ocean Necropolis და PojavLauncher",
      overviewSpeech:
        "ამ განყოფილებაშია ორი უმთავრესი გაიდი: ვულკანის სამჭედლო და ელიასის რუნები (სადაც +1-დან +5-მდე გაძლიერება უფასოა, რუნები ჯდება +10-დან, ხოლო 20 სამჭედლოს ესენცია 100 პროცენტიან გარანტიას გაძლევს) და ტელეფონით თამაშის სრული ინსტრუქცია PojavLauncher-ზე Java 1.20.4 ვერსიით.",
      examples: [
        "რა შანსია +10 და +15 გაძლიერებაზე?",
        "Crumpled Scroll რით განსხვავდება Normal-ისგან?",
        "რამდენი ესენცია სჭირდება 100% ენერგიას?",
        "სად მოვიპოვო სქროლები და სამჭედლოს ესენცია?",
        "ტელეფონზე რამდენი RAM უნდა მივუთითო PojavLauncher-ში?"
      ],
      quickCards: [
        {
          icon: "⚒️",
          tag: "/upgrade",
          title: "ვულკანის სამჭედლო — შანსები & Crumpled",
          desc: "+1..+5 უფასო · Normal არ აგდებს დონეს · ყოველ +5-ზე Speed",
          searchQuery: "ვულკანის სამჭედლო upgrade შანსების ცხრილი Crumpled Scroll",
          docHints: ["⚒️ სამჭედლო, ელიასი, რუნები & Upgrade Energy"],
          speech:
            "სამჭედლოში /upgrade-ით +1 არის 100 პროცენტი, ხოლო +1-დან +5-მდე მასალა საერთოდ არ გჭირდება. Normal Scroll მარცხზე დონეს არ აგდებს. Crumpled Scroll მოითხოვს 90 პროცენტით ნაკლებ მასალას და EXP-ს, მაგრამ მარცხზე დონეს 1-ით აგდებს. ყოველ მე-5 დონეზე მახვილი იღებს +0.05 Attack Speed-ს."
        },
        {
          icon: "🔮",
          tag: "/elias",
          title: "რუნმაისტერი ელიასი & 100% Upgrade Energy",
          desc: "რუნები +10-დან (დონე - 9) · 1 ესენცია = +5% · Slot 32 & 42",
          searchQuery: "რუნმაისტერი ელიასი elias ტევადობა Upgrade Energy ესენცია 32 42 38",
          docHints: ["⚒️ სამჭედლო, ელიასი, რუნები & Upgrade Energy"],
          speech:
            "ელიასთან /elias რუნები ჯდება მხოლოდ +10 ან მაღალ ნივთზე და მაქსიმალური რაოდენობაა ნივთის დონეს მინუს 9. Sealed Scroll-ების გადაცვლა სლოტ 38-ში უფასოა. 100 პროცენტიანი გარანტიისთვის 1 სამჭედლოს ესენცია მატებს 5 პროცენტს, 20 ცალი კი 100 პროცენტს — ჩასხმა სლოტ 32-ში, ხოლო გარანტიის ჩართვა სლოტ 42-ში."
        },
        {
          icon: "📱",
          tag: "მობილური",
          title: "ტელეფონით თამაში (PojavLauncher)",
          desc: "Android/iOS · Release 1.20.4 · RAM 1500-3500 MB",
          searchQuery: "ტელეფონით PojavLauncher Android iOS RAM MOUSE KBD PRI SEC",
          docHints: ["📱 როგორ ვითამაშოთ ტელეფონით (PojavLauncher)"],
          speech:
            "ტელეფონზე გადმოწერე PojavLauncher, შექმენი Local Account უფასოდ ან შედი Microsoft-ით და აირჩიე Release 1.20.4. Java Tweaks-ში 4 გიგაბაიტიან ტელეფონზე მიუთითე 1500-2000 მეგაბაიტი, 6-8 გიგაბაიტიანზე 2500-3500. IP არის Shinauri წერტილი online, შემოსვლისას გაიარე /register."
        }
      ],
      tiers: [
        {
          level: 1,
          label: "🔴 სერვერის მთავარი გაიდები",
          items: [
            { title: "⚒️ სამჭედლო, ელიასი, რუნები & Upgrade Energy", note: "/upgrade, /elias, /dungeonshop, Ocean Necropolis, 100% Pity" },
            { title: "📱 როგორ ვითამაშოთ ტელეფონით (PojavLauncher)", note: "Android & iOS, RAM ოპტიმიზაცია, მართვის ღილაკები" }
          ]
        },
        {
          level: 2,
          label: "🟡 დაწყების ინფორმაცია",
          items: [
            { title: "🌐 სერვერის ინფორმაცია (IP, ვერსია და შესვლა)", note: "Shinauri.online · Java Edition 1.20.4" }
          ]
        }
      ]
    },
    {
      id: "bosses",
      icon: "👹",
      shortName: "ბოსები & დანჯენები",
      name: "ბოსები და დანჯენები — Ender Dragon, Kaldor & Field ბოსები",
      subtitle: "რეიდების ტაქტიკა, სტატები, Leash წესები, ფულადი ჯილდოები და 522-სლოტიანი Loot Table",
      overviewSpeech:
        "Shinauri-ზე 4 უძლიერესი ბოსია: End-ის 7-დღიანი მსოფლიო ბოსი Ender Dragon 250 ათასი HP-ით და 50 მილიონამდე ჯილდოთი; დაწყევლილი სასახლის რეიდ ბოსი Kaldor 10 ათასი HP-ით, 4 გასაღებითა და 1 მილიონიანი Last Hit ჯილდოთი; და ორი 2000 HP-იანი ფილდ ბოსი — King Skeleton და King of Zombies.",
      examples: [
        "Ender Dragon-ის კრისტალები როდის დავამტვრიო?",
        "Boss Kaldor-ზე რა ჯილდო და რა სკივრებია?",
        "King Skeleton-ს ზიანი რატომ არ აკლდება?",
        "King of Zombies-ზე სვეტზე ასვლა შეიძლება?"
      ],
      quickCards: [
        {
          icon: "🐉",
          tag: "250,000 HP",
          title: "Ender Dragon — 14 კრისტალი & 522 Loot",
          desc: "$45M Last Hit + $5M (10k+ DMG) · /enddragon · 7 დღე CD",
          searchQuery: "Ender Dragon 250000 14 კრისტალი Loot Table Shulker",
          docHints: ["🐉 Ender Dragon — End World Raid Boss & Loot Table (522 სლოტი)"],
          speech:
            "Ender Dragon-ზე 14 კრისტალი დაამტვრიე ზუსტად სხივის მომენტში, რომ 2500 True ზიანი მიაყენო და 500 HP რეგენერაცია შეაჩერო. ფრთხილად Dragon Breath-თან — წამში 200 True ზიანი გადის აბჯარში! Last Hit იღებს 45 მილიონ დოლარს, 10 ათას+ ზიანზე ყველა მონაწილე 5 მილიონს, პლუს 100 გარანტირებული Shulker Box და ექსკლუზიური სეტები."
        },
        {
          icon: "🏰",
          tag: "10,000 HP",
          title: "დაწყევლილი სასახლე & Boss Kaldor",
          desc: "4 Abyss Key + 4 სკივრი · $1,000,000 Last Hit · გუნდური",
          searchQuery: "დაწყევლილი სასახლე Boss Kaldor Abyss Key 1000000",
          docHints: ["🏰 დაწყევლილი სასახლე & Boss Kaldor (Raid Dungeon)"],
          speech:
            "Boss Kaldor-ს აქვს 10 ათასი HP, 100 დაცვა და 200 ზიანი. მარტო არ შეხვიდე — აიღე Buffer-ის ბაფები, Noblesse Blessing, Guardian Angel და Escape Scroll. სიკვდილისას ვარდება 4 ცეცხლგამძლე უფსკრულის გასაღები 4 სკივრისთვის, ხოლო ბოლო დარტყმა იღებს 1 მილიონ დოლარს და 50 ათას EXP-ს."
        },
        {
          icon: "🏹",
          tag: "2,000 HP",
          title: "King Skeleton — ჯერ ცხენი მოკალი!",
          desc: "ფაზა 1: 0 DMG სანამ ცხენი ცოცხალია · 50 ბლოკი Leash",
          searchQuery: "King Skeleton ჩონჩხცხენი 500 HP ფაზა Leash",
          docHints: ["🏹 King Skeleton — ჩონჩხცხენის მხედარი (Field Boss)"],
          speech:
            "King Skeleton-ს აქვს 2000 HP და 2 ფაზა. პირველ ფაზაში სანამ მისი 500 HP-იანი ჩონჩხცხენი ცოცხალია, მეფე საერთოდ არ იღებს ზიანს — ჯერ ცხენი გაანადგურე! სვეტზე ასვლა ისჯება, ხოლო 50 ბლოკზე მეტით გატყუებისას ბოსი სრულად იკურნება."
        },
        {
          icon: "🧟",
          tag: "2,000 HP",
          title: "King of Zombies — სამეფო ფარი & Anti-Pillar",
          desc: "100 DEF · 50 DMG · ბლოკავს Melee და ისრებს · 50ბ Leash",
          searchQuery: "King of Zombies 2000 HP 100 DEF ფარი Anti-Pillar Leash",
          docHints: ["🧟 King of Zombies — დაუმარცხებელი ტირანი (Field Boss)"],
          speech:
            "King of Zombies-ს აქვს 2000 HP, 100 დაცვა და 50 ბაზისური ზიანი. ფარით ბლოკავს როგორც ხმალს, ისე ისრებს. არ ახვიდე ბლოკების სვეტზე — Anti-Pillar გსჯის, ხოლო არენიდან 50 ბლოკზე მეტით გატყუებისას სპაუნზე ბრუნდება და სრულად ივსებს სიცოცხლეს."
        }
      ],
      tiers: [
        {
          level: 1,
          label: "🔴 უმაღლესი რეიდ ბოსები",
          items: [
            { title: "🐉 Ender Dragon — End World Raid Boss & Loot Table (522 სლოტი)", note: "250k HP, 14 კრისტალი, $50M, 7-დღიანი რესპაუნი" },
            { title: "🏰 დაწყევლილი სასახლე & Boss Kaldor (Raid Dungeon)", note: "10k HP, 200 DMG, 4 გასაღები, $1M Last Hit" }
          ]
        },
        {
          level: 2,
          label: "🟡 ღია სამყაროს ფილდ ბოსები",
          items: [
            { title: "🏹 King Skeleton — ჩონჩხცხენის მხედარი (Field Boss)", note: "2k HP + 500 HP ცხენი (ფაზა 1 იმუნიტეტი)" },
            { title: "🧟 King of Zombies — დაუმარცხებელი ტირანი (Field Boss)", note: "2k HP, 100 DEF, ფარის ბლოკი, Anti-Pillar" }
          ]
        }
      ]
    },
    {
      id: "rules",
      icon: "📜",
      shortName: "სერვერი & წესები",
      name: "სერვერის ინფორმაცია (IP) და ოფიციალური წესები",
      subtitle: "Shinauri.online (Java 1.20.4) · აკრძალვები, დაშვებული მოდები და სანქციები",
      overviewSpeech:
        "Shinauri-ს IP მისამართია Shinauri წერტილი online, ვერსია Java 1.20.4. სერვერზე მკაცრად აკრძალულია შეურაცხყოფა, სპამი, სხვა სერვერების რეკლამა, X-Ray, ჩეთები, ავტო-კლიკერები, ბაგების გამოყენება და გრიფინგი. ნებადართულია მხოლოდ OptiFine, Sodium და Iris.",
      examples: [
        "რა მოდებია დაშვებული სერვერზე?",
        "X-Ray ტექსტურ-პაკი შეიძლება?",
        "სხვა სერვერის რეკლამაზე რა სასჯელია?",
        "როგორ დავრეგისტრირდე სერვერზე?"
      ],
      quickCards: [
        {
          icon: "🚫",
          tag: "აკრძალულია",
          title: "ჩეთები, X-Ray, გრიფინგი & რეკლამა",
          desc: "X-Ray/კლიკერი/ბაგები = ბანი · დაშვებულია OptiFine/Sodium/Iris",
          searchQuery: "წესები X-Ray ჩეთი ავტო-კლიკერი OptiFine Sodium გრიფინგი რეკლამა",
          docHints: ["📜 სერვერის ოფიციალური წესები"],
          speech:
            "აკრძალულია X-Ray ტექსტურ-პაკიც კი, ჰაკ-კლიენტები, ავტო-კლიკერები და ბაგების გამოყენება — ეს ყველაფერი მყისიერი ბანით ისჯება. სხვა სერვერის რეკლამა პირადშიც მუდმივი ბანია. აკრძალულია გრიფინგი და ქურდობა. დაშვებულია მხოლოდ ვიზუალური და ოპტიმიზაციის მოდები: OptiFine, Sodium და Iris."
        },
        {
          icon: "🌐",
          tag: "შესვლა",
          title: "სერვერზე შემოსვლის ინსტრუქცია",
          desc: "IP: Shinauri.online · Java Edition 1.20.4 · 24/7",
          searchQuery: "სერვერის IP Shinauri.online ვერსია Java 1.20.4 როგორ შემოვიდე",
          docHints: ["🌐 სერვერის ინფორმაცია (IP, ვერსია და შესვლა)"],
          speech:
            "ჩართე Minecraft Java Edition 1.20.4, შედი Multiplayer-ში, დააჭირე Add Server და მისამართში ჩაწერე Shinauri წერტილი online. სერვერი მუშაობს 24 საათი კვირაში 7 დღე."
        }
      ],
      tiers: [
        {
          level: 1,
          label: "🔴 სავალდებულო წესები და ინფორმაცია",
          items: [
            { title: "📜 სერვერის ოფიციალური წესები", note: "ქცევა, ჩათი, რეკლამა, ჩეთები, გრიფინგი, სანქციები" },
            { title: "🌐 სერვერის ინფორმაცია (IP, ვერსია და შესვლა)", note: "Shinauri.online · Java 1.20.4" },
            { title: "📱 როგორ ვითამაშოთ ტელეფონით (PojavLauncher)", note: "Android & iOS შემოსვლა, /register, /login" }
          ]
        }
      ]
    }
  ];

  global.SHINAURI_MENUS = SHINAURI_MENUS;
})(window);
