(function (global) {
  "use strict";

  const SHINAURI_SIMPLIFIED = {
    1: {
      summary:
        "Shinauri არის ქართული MMORPG Survival Minecraft სერვერი (Java Edition 1.20.4), რომლის IP მისამართია Shinauri.online და მუშაობს 24/7.",
      bullets: [
        "სერვერის IP: Shinauri.online | ვერსია: Minecraft Java Edition 1.20.4.",
        "შესვლა: Multiplayer → Add Server → ჩაწერე Shinauri.online → Done.",
        "სერვერი აერთიანებს Survival-ს და MMORPG სისტემებს: კლასები, ქვესტები, რუნები, სამჭედლო, ბოსები და გილდიები."
      ]
    },
    2: {
      summary:
        "სერვერზე მკაცრად აკრძალულია შეურაცხყოფა, რეკლამა, ჩეთები (X-Ray, ავტო-კლიკერი, ბაგების გამოყენება) და გრიფინგი — ნებადართულია მხოლოდ OptiFine, Sodium და Iris.",
      bullets: [
        "ურთიერთპატივისცემა: აკრძალულია შეურაცხყოფა, რასიზმი, დისკრიმინაცია და სიძულვილის ენა.",
        "ჩათი: აკრძალულია სპამი, Flood, უაზრო CAPS; სხვა სერვერის რეკლამა (PM-შიც) ისჯება მუდმივი ბანით.",
        "ჩეთები: X-Ray (ტექსტურ-პაკიც), Hacked Client, ავტო-კლიკერი და გლიჩების გამოყენება ისჯება ბანით; დაშვებულია მხოლოდ ვიზუალური/ოპტიმიზაციის მოდები (OptiFine, Sodium, Iris).",
        "ქონება: აკრძალულია სხვისი ნაგებობის დაზიანება (Griefing), ქურდობა და ტერიტორიის ჩახერგვა."
      ]
    },
    3: {
      summary:
        "ყველა იწყებს მოგზაურად — ნებისმიერი კლასის გასახსნელად საჭიროა მისი 3 თემატური AuraSkills სკილის 15 დონეზე აყვანა (15+15+15); პირველი არჩევანი უფასოა, შეცვლა ღირს 100,000 დოლარი და აქვს 3-დღიანი ლოდინი.",
      bullets: [
        "მენიუ იხსნება ბრძანებით /class (ან /კლასი); მწვანედ ჩანს 15 დონეზე აყვანილი სკილები, წითლად — დასაქაჩი.",
        "საბრძოლო კლასები: მშვილდოსანი (Archery+Agility+Foraging), რაინდი (Fighting+Defense+Mining), დუელისტი (Fighting+Agility+Defense), მცველი/Tank (Defense+Mining+Fighting).",
        "მაგია & Support: მკვლელი (Agility+Fighting+Alchemy), მაგი (Enchanting+Alchemy+Mining), მკურნალი (Alchemy+Farming+Enchanting), მხარდამჭერი/Buffer (Foraging+Enchanting+Farming).",
        "პირველი არჩევანი: უფასო (0 დოლარი); გადარჩევა (Respec): 100,000 დოლარი, 72-საათიანი (3 დღე) გაგრილება და ახალი კლასის 15+15+15 სკილები."
      ]
    },
    4: {
      summary:
        "რაინდი (Knight — Iron Vanguard) არის 32 HP-იანი მძიმე მეომარი ცალი ხმლით — მისი ყველა უნარი მუშაობს მხოლოდ მაშინ, როცა მარცხენა ხელი სრულიად ცარიელია!",
      bullets: [
        "სტატები და ოქროს წესი: 32 HP (16 გული), სისწრაფე 0.20; მთავარ ხელში ხმალი, მეორე ხელი (Offhand) მკაცრად ცარიელი (ფარისა და ტოტემის გარეშე).",
        "პასივები: -15% ფიზიკური ზიანი, 75% უკუგდების დაცვა, +15% ხმლის ზიანი, ხოლო დებუფიან მტერზე ყოველ დარტყმაზე +1.5 HP და +10 მანა.",
        "სკილები: იერიში (Shift/CTRL+Right-Click — 7 ბლოკი, 2X ზიანი + 1.5წმ Stun), ჯავშნის დამსხვრევა (Shift/CTRL+Left-Click — 1.5X, +25% ზიანი და ფარის/Aegis-ის გათიშვა 5 წამით).",
        "ბანერი (F — 10წმ Strength III, Resistance III და დებუფების იმუნიტეტი) და ულტი ურყევი ნება (Shift+F — 8 წამი 100% უკვდავება, ჯერ +50% DMG & 100% Crit, შემდეგ +16 HP რეგენერაცია)."
      ]
    },
    5: {
      summary:
        "დუელისტი (Duelist — Blade Dancer) იბრძვის ორივე ხელში ხმლით, აქვს 30 HP და უმაღლესი 1v1 ზიანი — Momentum-ით და Adrenaline-ით შეუძლია 4.5-ჯერადი დარტყმების მიყენება!",
      bullets: [
        "სტატები და წესი: 30 HP (15 გული), სისწრაფე 0.22 (+10%); სკილები მუშაობს მხოლოდ მაშინ, როცა ორივე ხელში ხმალი გიჭირავს.",
        "პასივები: Momentum (10 დარტყმაზე მუდმივი 3X ზიანი, სანამ 5 წამში ერთხელ ურტყამ) + Adrenaline (დაბალ HP-ზე +50%-მდე ზიანი, ჯამში 4.5X!).",
        "სკილები: Blade Dash (Shift/CTRL+Right-Click — 8 ბლოკით წინ + 3X კრიტი) და Parry & Riposte (Shift/CTRL+Left-Click — 2წმ ბლოკი, დარტყმისას 0 DMG, მტერს Stun და 2.5X კონტრდარტყმა).",
        "Blade Trance (F — 10წმ Speed III, Strength III, 25% Lifesteal, 2x სტეკები) და Grand Duel (Shift+F — ტელეპორტი და 8-ბლოკიანი რინგი, გაქცევაზე უკან აბრუნებს, +25% DMG, -40% გარე ზიანი)."
      ]
    },
    6: {
      summary:
        "მცველი (Tank) არის 30 HP-იანი ფრონტის დამცველი ხმლითა და ფარით (ნაჯახი დაბლოკილია!) — იზიდავს ბოსების აგრესიას, ბლოკავს დარტყმებს და 2-ჯერად ზიანს უბრუნებს მტერს.",
      bullets: [
        "სტატები და იარაღი: 30 Max HP (+10 HP), +20% Armor Toughness, სისწრაფე 0.19 (-5%); დაშვებულია ხმალი და ფარი, ნაჯახი (Axe) აკრძალულია.",
        "პასივები: Colossus (+20% Knockback დაცვა) და Aegis Block (25% შანსი ფარით შეტევის 100%-ით დაბლოკვის).",
        "სკილები: Iron Fortress (Shift/CTRL+Right-Click — 10წმ -60% ზიანი და 2X ზიანის არეკვლა მტერზე) და Ground Slam (Shift/CTRL+Left-Click — 10 ბლოკში ჰაერში აგდება, Slowness II, 6 DMG).",
        "Taunt (F — Absorption II + Regeneration I და 10 ბლოკში ყველა მონსტრის აგროს საკუთარ თავზე აღება) და Hook & Bind (Shift+F — 20 ბლოკიდან მოთრევა და 3-წამიანი Stun)."
      ]
    },
    7: {
      summary:
        "მშვილდოსანი (Archer) არის სწრაფი დისტანციური კლასი მხოლოდ მშვილდით — მუდმივად აქვს +25% ისრის ზიანი, სრული უჩინარობა, გაყინვის ისარი და 10-ისრიანი ზალპი.",
      bullets: [
        "სტატები და პასივი: 20 HP, სისწრაფე 0.22 (+10%), მხოლოდ მშვილდი (Bow); არწივის თვალი აძლევს +25% ზიანს ყველა ისარზე.",
        "ქარის ნაბიჯი (Shift/CTRL+Right-Click): უკან ხტომა, Speed III (10წმ) და სრული სტელსი 5 წამით (აბჯარიც უჩინარდება, მაგრამ Fall Damage რჩება!).",
        "ყინულის ისარი (Shift/CTRL+Left-Click): +8 ზიანი, Slowness III და Weakness I (5 წამით).",
        "ისრების წვიმა (F — ხარჯავს 20 ისარს Infinity-ზეც და ისვრის 10 სწრაფ ისარს) და მონადირის ნიშანი (Shift+F — 35 ბლოკში Glow + შემდეგი გასროლა 2X ზიანით!)."
      ]
    },
    8: {
      summary:
        "მკურნალი (Healer) 2.0 არის გუნდის გადამრჩენელი სანთლით მარცხენა ხელში — კურნავს აურით, ხსნის დებუფებს, იცავს სიკვდილისგან (Death Ward) და 50+ ალქიმიაზე მკვდარი მეგობრის გაცოცხლებაც შეუძლია!",
      bullets: [
        "სტატები და იარაღი: 20 HP, სისწრაფე 0.30; სკილები მუშაობს მხოლოდ მაშინ, როცა Offhand-ში სანთელი (Candle) გიჭირავს.",
        "პასივი (მარადიული ალი): ყოველ 10 წამში 10 ბლოკში კურნავს მოკავშირეებს, ხოლო თუ მტერი დაგარტყამს — წმინდა ცეცხლში იწვის.",
        "სკილები: საკურთხეველი (CTRL+Right-Click — 6წმ სამკურნალო წრე + Resistance I), განმწმენდი ნათება (CTRL+Left-Click — Cleanse + 6 ოქროს გული, მტრებს აბრმავებს 5წმ) და მადლის სხივი (F — ძლიერი ბერსტ-ჰილი ან მტერზე დარტყმა).",
        "ულტიმეიტი ღვთიური სასწაული (Shift+F — 500 Mana, 1 საათი CD): 20 ბლოკში 100% Full HP, 5წმ სიკვდილისგან დაცვა (ტოტემივით) და Alchemy 50+-ზე გარდაცვლილი მეგობრის თავით მყისიერი გაცოცხლება!"
      ]
    },
    9: {
      summary:
        "მხარდამჭერი (Buffer) არის ორმაგი რეჟიმის მთავარსარდალი (25 HP, 0.30 სისწრაფე) — რქით აძლიერებს შეტევას, ხოლო 16-ფერიანი რელიქვია-ბანერებით გუნდს 30-წუთიან ღვთიურ ბაფებს აძლევს!",
      bullets: [
        "ორმაგი რეჟიმი Offhand-ში: საომარი რქა (Goat Horn) გაძლევს War Aura-ს (+5 DMG, +10 Armor, +10 Max HP), ხოლო ბანერი — 5X მანის რეგენერაციას (+20 Mana/2წმ).",
        "საბრძოლო სკილები: Armor Sunder (CTRL+Right-Click — მტერი იღებს +30%/+45% მეტ ზიანს) და War Rally (CTRL+Left-Click — Cleanse, +4 ოქროს გული, Speed II და 8წმ Knockback იმუნიტეტი).",
        "Stance Mastery (F — რელიქვიის 30წთ ბაფი ან რქის Strength I/Haste II/Resistance I) და ულტი ომის ღმერთის ავანგარდი (Shift+F — 30წმ +25 Mana/წმ, +35% ყველა DMG და -30% მიღებული ზიანი!).",
        "16-ფერიანი რელიქვია-ბანერები: თითოეულს აქვს 50 მუხტი, მოქმედებს 30 წუთი, ძლიერდება Foraging 20/30/50 დონეზე და ერთ მოთამაშეზე ეტევა მაქსიმუმ 6 ბაფი (FIFO — მე-7 ბაფი შლის უძველესს)."
      ]
    },
    10: {
      summary:
        "Shinauri-ზე ტელეფონით (Android & iOS) შეგიძლია ითამაშო PojavLauncher-ით Release 1.20.4 ვერსიაზე — IP არის Shinauri.online, ხოლო შემოსვლისას უნდა გაიარო /register ან /login.",
      bullets: [
        "გადმოწერა: Android-ზე Google Play Store-დან (PojavLauncher); iOS-ზე AltStore / SideStore / Scarlet-ით.",
        "ანგარიში და ვერსია: დაამატე Local Account (უფასო ნიკით) ან Microsoft Account და აირჩიე Release 1.20.4.",
        "RAM ოპტიმიზაცია (Java Tweaks): 4GB ტელეფონზე მიუთითე 1500–2000 MB, 6–8GB+-ზე 2500–3500 MB (მთლიანი მეხსიერება არ მისცე!).",
        "შესვლა და მართვა: Multiplayer → Add Server → Shinauri.online; ჩათში /register [პაროლი] [გამეორება] ან /login [პაროლი]; მენიუებისთვის გამოიყენე MOUSE, ჩათისთვის KBD, დარტყმისთვის PRI და გამოყენებისთვის SEC."
      ]
    },
    11: {
      summary:
        "ნივთების გაძლიერება ხდება ვულკანის სამჭედლოში (/upgrade, +1..+5 უფასოა), +10 დონიდან ემატება რუნები ელიასთან (/elias, ლიმიტი = დონე - 9), ხოლო 100%-იანი გარანტიისთვის მუშაობს Upgrade Energy (20 ესენცია = 100%).",
      bullets: [
        "სამჭედლო (/upgrade): +1 (100%)..+5 უფასოა; +6-დან სჭირდება მასალა (Netherite Ingot / Diamond Block და ა.შ.); ყოველ მე-5 დონეზე იარაღი იღებს +0.05 Attack Speed-ს.",
        "სქროლები: Normal Scroll მარცხზე დონეს არ აგდებს; Crumpled Scroll 90%-ით იაფია, მაგრამ მარცხზე დონეს 1-ით აგდებს.",
        "რუნმაისტერი ელიასი (/elias): რუნები ჯდება +10 დონიდან, მაქსიმალური რაოდენობა = დონე - 9 (+10 → 1, +15 → 6, +20 → 11); Strength (Melee), Dexterity (მშვილდი), Toughness (აბჯარი); სლოტი 38 Sealed Scroll-ს უფასოდ გარდაქმნის.",
        "Upgrade Energy (Pity 100%): მარცხი მატებს +1% Energy-ს (Crumpled +0.1%), 1 სამჭედლოს ესენცია = +5% (20 ცალი = 100%); სლოტი 32 ასხამს ესენციას (Shift+Click ავსებს 100%-მდე), სლოტი 42 რთავს/თიშავს გარანტიის გამოყენებას."
      ]
    },
    12: {
      summary:
        "დაწყევლილი სასახლე არის გუნდური რეიდ-დანჯენი, სადაც ბინადრობს Boss Kaldor (10,000 HP, 100 DEF, 200 DMG) — დამარცხებისას ვარდება 4 უფსკრულის გასაღები სკივრებისთვის, ხოლო ბოლო დარტყმა იღებს 1,000,000 დოლარს!",
      bullets: [
        "Boss Kaldor: 10,000 HP, 100 DEF, 50 Toughness, 200 DMG — არენას არ ტოვებს და შორიდან მსროლელებს თავისთან იზიდავს; მისი ფაზები გასაიდუმლოებულია.",
        "4 გასაღები და 4 სკივრი: სიკვდილისას არენაზე ჩნდება 4 ცეცხლგამძლე Abyss Key, რომლებითაც იხსნება 4 ლეგენდარული სკივრი (ნეზერაითი, Beacon, Totem, Smithing Templates, ფრაგმენტები).",
        "Last Hit Bounty (ბოლო დარტყმა): 1,000,000 დოლარი ბალანსზე, 50,000 EXP + 128 EXP ბოთლი და სამახსოვრო ისტორიული წიგნი.",
        "მომზადება: მარტო შესვლა სახიფათოა — აიღე Buffer NPC-ის 30-წუთიანი ბაფები, Noblesse Blessing, Guardian Angel (3წმ God Mode) და Blessed Scroll of Escape!"
      ]
    },
    13: {
      summary:
        "Ender Dragon არის 7-დღიანი World Raid Boss 250,000 HP-ით — პორტალი თავად უნდა ააწყო, დაამტვრიო 14 კრისტალი სხივის მომენტში (-2,500 True DMG), ხოლო ჯილდოა 45 მილიონი დოლარი Last Hit-ზე, 5 მილიონი 10,000+ DMG-ზე და 522-სლოტიანი ეპიკური ლუთი!",
      bullets: [
        "End-ის წესები: პორტალი თავად ააწყვე; /sethome, /tpa, /back და /claim გამორთულია; ბრძოლაში გასვლა (Quit) სიკვდილია; ცოცხალი ტაიმერი ნახე /enddragon-ით (რესპაუნი ზუსტად 7 დღეში).",
        "სტატები: 250,000 HP, 500 RPG Armor, 550 Toughness (საწოლებით ჩიზი დაბლოკილია), 250 DMG შეტევა და 100 True DMG Dragon Breath (აბჯარში გადის!).",
        "14 კრისტალის ტაქტიკა: მიბმული კრისტალი წამში +500 HP-ს უვსებს — დაამტვრიე ზუსტად თეთრი სხივის დროს, რომ -2,500 True DMG მიაყენო (კრისტალი 60 წამში ბრუნდება).",
        "ჯილდოები: Last Hit — 45 მილიონი დოლარი + 9M EXP; მონაწილეობა (10,000+ DMG) — 5 მილიონი + 1M EXP; პლუს 522-სლოტიანი Loot (Dragonlord/Voidscale სეტები, Mythic რუნები, 100 სავსე Shulker Box, 80 Shulker სპაუნერი!)."
      ]
    },
    14: {
      summary:
        "King Skeleton არის 2-ფაზიანი Field Boss (2,000 HP) — პირველ ფაზაში სრულიად უვნებელია სანამ მისი 500 HP-იანი ჩონჩხცხენი ცოცხალია, მეორე ფაზაში კი რისხდება და მახვილით გდევნის.",
      bullets: [
        "სტატები: King Skeleton 2,000 HP (1,000 გული), ჩონჩხცხენი 500 HP და 50 Armor.",
        "ფაზა 1 (მხედარი): სანამ ცხენი ცოცხალია, ბოსი 0 ზიანს იღებს — ჯერ აუცილებლად მოკალი ჩონჩხცხენი!",
        "ფაზა 2 (განრისხებული მეფე): ცხენის დაცემისას ეკიდება სულის ცეცხლი, იღებს მახვილს და იწყებს აგრესიულ დევნას.",
        "არენის წესები: სვეტზე ასვლა (Anti-Cheese) მკაცრად ისჯება; არენიდან 50 ბლოკზე მეტით გატყუებისას (Leash) ბრუნდება სპაუნზე და სრულად ივსებს HP-ს."
      ]
    },
    15: {
      summary:
        "King of Zombies არის 2,000 HP-იანი მძიმე Field Boss (100 DEF, 50 Base DMG) სამეფო ფარით, რომელიც ბლოკავს დარტყმებსა და ისრებს, სჯის სვეტზე ასვლას და 50 ბლოკზე გატყუებისას სრულად იკურნება.",
      bullets: [
        "სტატები: 2,000 HP (1,000 გული), 100 DEF, 50 Base DMG, სამეფო ფარი და ლეგენდარული მახვილი.",
        "სამეფო ფარი: შეუძლია სრულად დაბლოკოს როგორც ახლო დარტყმები (Melee), ისე შორიდან ნასროლი ისრები (Ranged).",
        "Anti-Pillar და 50-ბლოკიანი Leash: ბლოკებზე ასვლას სჯის დამსჯელი მექანიზმით, ხოლო 50+ ბლოკზე გატყუებისას ბრუნდება ტახტზე და 2,000-ვე HP-ს აღიდგენს."
      ]
    }
  };

  // Future-proof title-keyed overrides & new doc summaries (immune to ID changes!).
  // When adding a new wiki .txt (e.g. Mage / Assassin / new Boss) or updating an existing rule:
  // add an entry here keyed by the exact document title from shinauri/manifest.json.
  const SIMPLIFIED_BY_TITLE = {};

  function autoSimplifyShinauriDoc(doc) {
    const db = global.SHINAURI_DB;
    const chunks = db && Array.isArray(db.chunks)
      ? db.chunks.filter((c) => c.docId === doc.id)
      : [];
    const lines = [];
    for (const ch of chunks.slice(0, 6)) {
      const cleaned = (ch.text || "")
        .replace(/[━─=]{4,}/g, " ")
        .split(/\n+/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 18 && s.length <= 240);
      for (const ln of cleaned) {
        if (lines.length < 5 && !lines.includes(ln)) lines.push(ln);
      }
      if (lines.length >= 5) break;
    }
    const summary = lines[0] || `${doc.title} — ${doc.category} (ოფიციალური ვიკი გაიდი).`;
    const bullets = lines.slice(1, 5);
    if (!bullets.length) bullets.push("დეტალური ოფიციალური ტექსტი იხილე კონკრეტიკის ღილაკით.");
    return { summary, bullets };
  }

  global.SHINAURI_SIMPLIFIED = SHINAURI_SIMPLIFIED;
  global.SHINAURI_SIMPLIFIED_BY_TITLE = SIMPLIFIED_BY_TITLE;
  global.getShinauriSimplifiedDoc = function (doc) {
    if (!doc) return { summary: "", bullets: [] };
    if (doc.title && SIMPLIFIED_BY_TITLE[doc.title]) return SIMPLIFIED_BY_TITLE[doc.title];
    if (SHINAURI_SIMPLIFIED[doc.id]) return SHINAURI_SIMPLIFIED[doc.id];
    return autoSimplifyShinauriDoc(doc);
  };
})(window);
