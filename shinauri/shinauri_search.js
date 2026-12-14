(function (global) {
  "use strict";

  const STOP_WORDS = new Set([
    "და", "ან", "თუ", "რომ", "არის", "იყოს", "უნდა", "რა", "რას", "როგორ", "როდის", "სად", "ვინ",
    "რატომ", "რამდენი", "რამდენ", "შეიძლება", "თუარა", "მე", "შენ", "ის", "ჩვენ", "თქვენ",
    "აქვს", "აქვთ", "არ", "ვერ", "კი", "ხო", "ეს", "იმ", "ამ", "ზე", "ში", "დან", "თვის",
    "მიერ", "შესახებ", "სერვერზე", "თამაშში", "მითხარი", "ამიხსენი", "მარტივად", "ვქნა",
    "მინდა", "გვინდა", "მაჩვენე", "მომეცი", "მომე", "დამიწერე", "გამიგე", "მიპოვე", "ვნახო", "ნახვა",
    "მოვისმინო", "გახსენი", "ბოტ", "ბოტო", "ინფო", "ინფორმაცია", "სისტემა", "სისტემის"
  ]);

  const CONCEPT_SYNONYMS = {
    ip: ["shinauri.online", "ip", "აიპი", "მისამართი", "1.20.4", "java", "ვერსია"],
    აიპი: ["shinauri.online", "ip", "მისამართი", "1.20.4", "java"],
    ვერსი: ["1.20.4", "java", "shinauri.online", "ip"],
    შესვლ: ["shinauri.online", "1.20.4", "java", "ip"],
    ტელეფონ: ["pojavlauncher", "android", "ios", "მობილური", "ram", "mouse", "kbd"],
    მობილურ: ["pojavlauncher", "ტელეფონით", "android", "ios", "ram"],
    pojav: ["pojavlauncher", "ტელეფონით", "1.20.4", "ram"],
    პოჯავ: ["pojavlauncher", "ტელეფონით", "1.20.4", "ram"],
    ანდროიდ: ["pojavlauncher", "ტელეფონით", "android"],
    რაინდ: ["knight", "iron vanguard", "single blade", "sunder", "undying will", "ბანერი"],
    knight: ["რაინდი", "iron vanguard", "single blade", "undying will"],
    დუელისტ: ["duelist", "blade dancer", "momentum", "adrenaline", "parry", "riposte", "grand duel"],
    duelist: ["დუელისტი", "momentum", "parry", "riposte", "grand duel"],
    ტანკ: ["მცველი", "tank", "aegis", "iron fortress", "taunt", "hook", "ფარი", "ნაჯახი"],
    მცველ: ["tank", "ტანკი", "aegis", "iron fortress", "taunt", "ფარი"],
    მშვილდოსან: ["archer", "eagle eye", "wind step", "frost arrow", "arrow volley", "hunter's mark", "ისარი"],
    არჩერ: ["archer", "მშვილდოსანი", "ისარი"],
    archer: ["მშვილდოსანი", "wind step", "frost arrow", "arrow volley", "hunter's mark"],
    მკურნალ: ["healer", "სანთელი", "candle", "eternal flame", "sanctuary", "divine miracle", "death ward", "გაცოცხლება"],
    ჰილერ: ["healer", "მკურნალი", "სანთელი", "divine miracle"],
    healer: ["მკურნალი", "სანთელი", "divine miracle", "death ward"],
    ბაფერ: ["buffer", "მხარდამჭერი", "ბანერი", "რელიქვია", "goat horn", "war aura", "armor sunder", "fifo"],
    მხარდამჭერ: ["buffer", "ბაფერი", "ბანერი", "რელიქვია", "goat horn", "fifo"],
    buffer: ["მხარდამჭერი", "ბაფერი", "ბანერი", "რელიქვია", "fifo"],
    კლას: ["პროგრესია", "/class", "/skills", "15+15+15", "რაინდი", "დუელისტი", "მცველი", "მშვილდოსანი", "მკურნალი", "მხარდამჭერი"],
    სკილ: ["/skills", "15+15+15", "კლასების პროგრესია"],
    სამჭედლო: ["upgrade", "ვულკანის", "crumpled", "normal scroll", "შანსი", "ესენცია"],
    აპგრეიდ: ["სამჭედლო", "upgrade", "upgrade energy", "ვულკანის", "crumpled", "ესენცია"],
    გაძლიერ: ["სამჭედლო", "upgrade", "upgrade energy", "ვულკანის", "რუნები", "ესენცია"],
    upgrade: ["სამჭედლო", "upgrade energy", "ვულკანის", "crumpled", "ესენცია"],
    სქროლ: ["crumpled", "normal scroll", "sealed scroll", "სამჭედლო", "ელიასი"],
    გრაგნილ: ["crumpled", "normal scroll", "sealed scroll", "სამჭედლო", "ელიასი"],
    ელიას: ["elias", "რუნმაისტერი", "რუნები", "ტევადობა", "strength", "dexterity", "toughness", "sealed scroll"],
    elias: ["ელიასი", "რუნები", "ტევადობა", "სლოტი 38"],
    რუნ: ["ელიასი", "elias", "ტევადობა", "strength", "dexterity", "toughness"],
    ესენცი: ["სამჭედლო", "upgrade energy", "pity", "5%", "20 ცალი", "სლოტი 32", "სლოტი 42"],
    პიტი: ["სამჭედლო", "pity", "upgrade energy", "ესენცია", "20 ცალი"],
    დრაკონ: ["ender dragon", "end", "250,000", "14 კრისტალი", "dragon breath", "enddragon", "45,000,000", "shulker"],
    ენდ: ["ender dragon", "end", "enddragon", "დრაკონი"],
    dragon: ["ender dragon", "დრაკონი", "კრისტალი", "enddragon", "loot table"],
    ლუტ: ["loot table", "522 სლოტი", "დრაკონი", "კალდორი", "ბოსები"],
    ლუთ: ["loot table", "522 სლოტი", "დრაკონი", "კალდორი", "ბოსები"],
    შალკერ: ["shulker", "ender dragon", "loot table"],
    კალდორ: ["kaldor", "დაწყევლილი სასახლე", "abyss key", "10,000", "1,000,000", "noblesse", "guardian angel"],
    დანჯენ: ["დაწყევლილი სასახლე", "kaldor", "abyss key", "raid dungeon"],
    რეიდ: ["raid dungeon", "kaldor", "ender dragon", "დაწყევლილი სასახლე"],
    ბოს: ["kaldor", "ender dragon", "king skeleton", "king of zombies"],
    kaldor: ["კალდორი", "დაწყევლილი სასახლე", "abyss key", "1,000,000"],
    ჩონჩხ: ["king skeleton", "ჩონჩხცხენი", "500 hp", "ფაზა", "leash"],
    სკელეტონ: ["king skeleton", "ჩონჩხცხენი"],
    skeleton: ["king skeleton", "ჩონჩხცხენი", "2,000 hp"],
    ზომბ: ["king of zombies", "ტირანი", "100 def", "ფარი", "anti-pillar", "leash"],
    zombie: ["king of zombies", "ზომბების მეფე", "100 def"],
    წეს: ["წესები", "x-ray", "ჩეთი", "გრიფინგი", "რეკლამა", "optifine", "sodium", "ბანი"],
    ჩეთ: ["x-ray", "hacked", "ავტო-კლიკერ", "გლიჩ", "ბანი", "optifine", "sodium"],
    ჩით: ["x-ray", "hacked", "ჩეთი", "ბანი"],
    გრიფ: ["გრიფინგი", "წესები", "ბანი"],
    მოდ: ["optifine", "sodium", "iris", "litematica", "წესები"],
    ოპტიფაინ: ["optifine", "sodium", "წესები"],
    სოდიუმ: ["sodium", "optifine", "წესები"]
  };

  function latinToGeorgian(input) {
    if (!input || /[\u10A0-\u10FF]/.test(input)) return input || "";
    const digraphs = [
      ["sh", "შ"], ["ch", "ჩ"], ["ts", "ც"], ["dz", "ძ"], ["gh", "ღ"], ["kh", "ხ"], ["zh", "ჟ"], ["th", "თ"]
    ];
    let s = input.toLowerCase();
    for (const [k, v] of digraphs) s = s.split(k).join(v);
    const map = {
      a: "ა", b: "ბ", g: "გ", d: "დ", e: "ე", v: "ვ", z: "ზ", t: "ტ", i: "ი", k: "კ", l: "ლ",
      m: "მ", n: "ნ", o: "ო", p: "პ", r: "რ", s: "ს", u: "უ", f: "ფ", q: "ქ", y: "ყ", w: "წ", j: "ჯ", h: "ჰ", c: "ც", x: "ხ"
    };
    let out = "";
    for (const ch of s) out += map[ch] || ch;
    return out;
  }

  function looseKa(str) {
    return (str || "")
      .toLowerCase()
      .replace(/თ/g, "ტ").replace(/ფ/g, "პ").replace(/ქ/g, "კ").replace(/ყ/g, "კ")
      .replace(/ჭ/g, "ჩ").replace(/წ/g, "ც").replace(/ღ/g, "გ").replace(/ხ/g, "ჰ");
  }

  function stemKa(w) {
    let s = (w || "").toLowerCase();
    if (s.length <= 4) return s;
    const suffixes = ["ებისთვის", "ებზე", "ებში", "ების", "ები", "ზე", "ში", "დან", "ით", "ის", "მა", "ს", "ი"];
    for (const suf of suffixes) {
      if (s.length - suf.length >= 3 && s.endsWith(suf)) return s.slice(0, -suf.length);
    }
    return s;
  }

  function tokenize(str) {
    const raw = (str || "").toLowerCase().match(/[\u10A0-\u10FFa-z0-9.+_-]+/g) || [];
    return raw.filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
  }

  function createShinauriSearchEngine(DB) {
    const docById = new Map();
    const docByTitle = new Map();
    const chunksByDoc = new Map();
    for (const d of DB.docs || []) {
      docById.set(d.id, d);
      docByTitle.set(d.title, d);
      chunksByDoc.set(d.id, []);
    }
    const indexedChunks = (DB.chunks || []).map((ch) => {
      if (chunksByDoc.has(ch.docId)) chunksByDoc.get(ch.docId).push(ch);
      const hay = `${ch.docTitle} ${ch.docCategory} ${ch.heading} ${ch.text}`.toLowerCase();
      return { ch, hay, looseHay: looseKa(hay) };
    });

    function search(query, opts = {}) {
      const q = (query || "").trim();
      const qLow = q.toLowerCase();
      const geoQ = latinToGeorgian(qLow);
      const qLoose = looseKa(qLow + " " + geoQ);

      // 1. Live Rune Capacity Calculator ("+15 ნივთს რამდენი რუნა ეტევა?")
      const runeCapMatch = qLow.match(/\+?\s*(\d{1,3})\s*(?:დონ|ნივთ|იარაღ|ხმალ|აბჯ|level|lvl)?.*რუნ|რუნ.*\+?\s*(\d{1,3})/);
      if (runeCapMatch && /რამდენ|ეტევა|ტევად|მაქს/i.test(qLow)) {
        const lvl = parseInt(runeCapMatch[1] || runeCapMatch[2], 10);
        const guideDoc = docByTitle.get("⚒️ სამჭედლო, ელიასი, რუნები & Upgrade Energy");
        const guideChunks = guideDoc ? chunksByDoc.get(guideDoc.id) || [] : [];
        if (lvl < 10) {
          const msg = `+${lvl} დონის ნივთზე რუნა ჯერ არ ჯდება — რუნმაისტერ ელიასთან (/elias) რუნების ჩასმა იწყება მხოლოდ +10 დონიდან!`;
          return {
            results: guideChunks.slice(0, 4),
            tokens: tokenize(q),
            intents: [{ label: "🧮 რუნების ტევადობის კალკულატორი" }],
            matchedDoc: guideDoc || null,
            simpleSummary: msg,
            simpleBullets: [
              "მინიმალური დონე რუნისთვის: +10.",
              "ფორმულა: მაქსიმალური რუნები = ნივთის დონე - 9 (+10 → 1 რუნა, +15 → 6 რუნა)."
            ],
            simpleSpeech: msg
          };
        }
        const cap = lvl - 9;
        const msg = `+${lvl} დონის ნივთს ელიასთან (/elias) ეტევა მაქსიმუმ ${cap} რუნა (ფორმულა: ${lvl} - 9 = ${cap}).`;
        return {
          results: guideChunks.slice(0, 4),
          tokens: tokenize(q),
          intents: [{ label: "🧮 რუნების ტევადობის კალკულატორი" }],
          matchedDoc: guideDoc || null,
          simpleSummary: msg,
          simpleBullets: [
            `გამოთვლა: +${lvl} დონე - 9 = ${cap} რუნა.`,
            "Strength მიდის Melee იარაღზე, Dexterity მშვილდზე, Toughness აბჯარზე.",
            "Sealed Scroll-ების უფასო გარდაქმნა: /elias → სლოტი 38."
          ],
          simpleSpeech: `+${lvl} დონის ნივთს ელიასთან ეტევა მაქსიმუმ ${cap} რუნა, რადგან ფორმულა არის ნივთის დონეს მინუს 9.`
        };
      }

      // 2. Honest Mage / Assassin Explanation (requirements exist in progression, no dedicated class post yet)
      if (!opts.skipAdvice && /\b(mage|assassin)\b|მაგი|მაგის|ასასინ|მკვლელ/i.test(qLow) && !/რაინდ|დუელ|ტანკ|მცველ|მშვილდ|მკურნალ|ბაფერ/i.test(qLow)) {
        const progDoc = docByTitle.get("📜 კლასების პროგრესიისა და გადარჩევის სისტემა (15+15+15)");
        const progChunks = progDoc ? chunksByDoc.get(progDoc.id) || [] : [];
        const isMage = /mage|მაგ/i.test(qLow);
        const clsName = isMage ? "მაგი (Mage)" : "მკვლელი (Assassin)";
        const reqs = isMage
          ? "Enchanting 15 LVL + Alchemy 15 LVL + Mining 15 LVL"
          : "Agility 15 LVL + Fighting 15 LVL + Alchemy 15 LVL";
        const summary = `${clsName}-ის გახსნის მოთხოვნები ოფიციალურ ვიკიში არის (${reqs}), თუმცა სკილების დეტალური ცალკე პოსტი Discord-ის #კლასები ჩენელში ჯერ არ გამოქვეყნებულა.`;
        return {
          results: progChunks.slice(0, 4),
          tokens: tokenize(q),
          intents: [{ label: `📜 ${clsName} — ოფიციალური პროგრესია` }],
          matchedDoc: progDoc || null,
          simpleSummary: summary,
          simpleBullets: [
            `${clsName}-ის გახსნის სკილები (/skills): ${reqs}.`,
            "პირველი კლასის არჩევა (/class) უფასოა; შეცვლა ღირს 100,000$ + 3-დღიანი Cooldown.",
            "სრული სკილების ვიკი ამ ეტაპზე გამოქვეყნებულია: რაინდი, დუელისტი, მცველი (Tank), მშვილდოსანი, მკურნალი 2.0 და მხარდამჭერი (Buffer)."
          ],
          simpleSpeech: summary
        };
      }

      // 3. Check Practical Advice Playbooks ("რა ვქნა?")
      const playbooks = global.SHINAURI_ADVICE_PLAYBOOKS || [];
      if (!opts.skipAdvice && q.length >= 3) {
        const looksLikeAdvice =
          /რა\s+ვქნა|როგორ|რამდენი|შეიძლება|აკრძალულ|ბანი|მოვკლ|მოვემზად|ავირჩიო|შემოვიდე|\?/.test(qLow) ||
          tokenize(q).length <= 4;
        if (looksLikeAdvice) {
          for (const pb of playbooks) {
            if ((pb.triggers || []).some((rx) => rx.test(qLow))) {
              const backing = search(pb.searchQuery, { docHints: pb.boostDocs || [], skipAdvice: true });
              return {
                results: backing.results,
                tokens: tokenize(q),
                intents: [{ label: `🧭 ${pb.title}` }],
                advicePlaybook: pb,
                matchedDoc: backing.results[0] ? docById.get(backing.results[0].docId) : null,
                simpleSummary: pb.summary,
                simpleBullets: pb.bullets,
                simpleSpeech: pb.speech
              };
            }
          }
        }
      }

      // 4. General Weighted Token + Concept Search
      const baseTokens = Array.from(new Set([...tokenize(qLow), ...tokenize(geoQ)]));
      const expanded = new Set(baseTokens);
      for (const t of baseTokens) {
        const st = stemKa(t);
        if (st.length >= 3) expanded.add(st);
        for (const [k, syns] of Object.entries(CONCEPT_SYNONYMS)) {
          if (t.includes(k) || k.includes(t) || looseKa(t).includes(looseKa(k))) {
            for (const s of syns) expanded.add(s.toLowerCase());
          }
        }
      }

      const allowedSet = opts.allowedDocTitles ? new Set(opts.allowedDocTitles) : null;
      const hintSet = opts.docHints ? new Set(opts.docHints) : null;

      const scored = [];
      for (const item of indexedChunks) {
        const ch = item.ch;
        if (allowedSet && !allowedSet.has(ch.docTitle)) continue;

        let score = 0;
        const titleLow = ch.docTitle.toLowerCase();
        const headLow = ch.heading.toLowerCase();
        if (hintSet && hintSet.has(ch.docTitle)) score += 18;
        if (qLow.length >= 3 && item.hay.includes(qLow)) score += 20;
        if (qLow.length >= 3 && titleLow.includes(qLow)) score += 28;

        for (const tok of baseTokens) {
          const lt = looseKa(tok);
          if (titleLow.includes(tok) || looseKa(titleLow).includes(lt)) score += 14;
          if (headLow.includes(tok) || looseKa(headLow).includes(lt)) score += 10;
          if (item.hay.includes(tok)) score += 6;
          else if (lt.length >= 3 && item.looseHay.includes(lt)) score += 4;
        }
        for (const ex of expanded) {
          if (baseTokens.includes(ex)) continue;
          if (titleLow.includes(ex)) score += 16;
          else if (headLow.includes(ex)) score += 9;
          else if (item.hay.includes(ex)) score += 3;
        }

        if (score > 0) scored.push({ score, ch });
      }

      scored.sort((a, b) => b.score - a.score);
      const topChunks = scored.slice(0, 6).map((x) => x.ch);
      const topDoc = topChunks[0] ? docById.get(topChunks[0].docId) : null;
      const simp = topDoc ? global.getShinauriSimplifiedDoc(topDoc) : null;

      return {
        results: topChunks,
        tokens: baseTokens,
        intents: topDoc ? [{ label: `${topDoc.category} › ${topDoc.title}` }] : [],
        matchedDoc: topDoc,
        simpleSummary: simp ? simp.summary : "",
        simpleBullets: simp ? simp.bullets : [],
        simpleSpeech: simp ? `${simp.summary} ${(simp.bullets || []).join(" ")}` : ""
      };
    }

    return { search, docById, docByTitle, chunksByDoc, latinToGeorgian, looseKa };
  }

  global.createShinauriSearchEngine = createShinauriSearchEngine;
})(window);
