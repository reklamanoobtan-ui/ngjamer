(function (global) {
  "use strict";

  // Main Hub Site Brand (obsidian black + Georgian crimson red + champagne gold logo theme)
  global.RP_SITE_BRAND = {
    name: "Georgian Roleplay",
    logo: "assets/site_logo.jpg",
    eyebrow: "GEORGIAN ROLEPLAY · ქართული აუდიო ბოტების ჰაბი",
    heading: "აირჩიე სერვერი",
    subtitle: "დააჭირე სერვერის ლოგოს წესების, კანონებისა და აუდიო ბოტის გასახსნელად"
  };

  // Multi-Server RP Hub configuration.
  // Each server carries its own accent/theme colors so the Hub stays in the main site's
  // obsidian-crimson-gold design, while entering a server switches to that server's own design.
  // To add a new GTA 5 RP server in the future:
  //   1) Put its logo in assets/<server_id>_logo.png
  //   2) Create its bot page (e.g. server2.html) with its own theme
  //   3) Add a new object to RP_SERVERS below — index.html automatically adjusts the layout!
  const RP_SERVERS = [
    {
      id: "ng-georgia",
      name: "NG Georgia",
      tagline: "GTA 5 RP · ოფიციალური კანონმდებლობა, წესები და აუდიო ბოტი",
      logo: "assets/ng_logo.png",
      href: "#ng",
      inPage: true,
      themeId: "ng",
      accent: "#2ee6d6",
      accent2: "#14b8a6",
      accentGlow: "rgba(46, 230, 214, 0.34)",
      badge: "🟢 GTA 5 RP · 96 დოკუმენტი · 12 მენიუ",
      discordName: "NG DC",
      discordUrl: "https://discord.gg/QEVPdPcdsr",
      websiteName: "NG საიტი",
      websiteUrl: "https://ge-gta.com/",
      live: true
    },
    {
      id: "shinauri",
      name: "Shinauri",
      tagline: "Minecraft MMORPG Survival (1.20.4) · კლასები, გაიდები, ბოსები, წესები და აუდიო ბოტი",
      logo: "assets/shinauri_logo.png",
      href: "shinauri.html",
      inPage: false,
      accent: "#38bdf8",
      accent2: "#22c55e",
      accentGlow: "rgba(56, 189, 248, 0.34)",
      badge: "🟢 Minecraft · 15 გაიდი · IP: Shinauri.online",
      discordName: "Shinauri DC",
      discordUrl: "https://discord.gg/A7pVN395fE",
      live: true
    }
    // Example for adding another server in the future:
    // {
    //   id: "second-rp",
    //   name: "მეორე RP სერვერი",
    //   tagline: "GTA 5 RP · წესები და აუდიო ასისტენტი",
    //   logo: "assets/second_rp_logo.png",
    //   href: "second_rp.html",
    //   accent: "#f59e0b",
    //   accent2: "#d97706",
    //   accentGlow: "rgba(245, 158, 11, 0.34)",
    //   badge: "🟢 აქტიური",
    //   discordName: "Second RP DC",
    //   discordUrl: "https://discord.gg/...",
    //   websiteName: "საიტი",
    //   websiteUrl: "https://...",
    //   live: true
    // }
  ];

  global.RP_SERVERS = RP_SERVERS;

  // Community / Creators Discord floating button displayed on the left side of the Hub (index.html)
  // Easily editable by collaborators: change name, url, or set logo: "assets/jamerrp_logo.png"
  global.RP_COMMUNITY_PROMO = {
    enabled: true,
    name: "JamerRp DC",
    url: "https://discord.gg/YuRspZqZX3",
    logo: ""
  };
})(window);
