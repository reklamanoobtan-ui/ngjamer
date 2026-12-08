(function (global) {
  "use strict";

  // Multi-Server RP Hub configuration.
  // To add a new GTA 5 RP server in the future:
  //   1) Put its logo in assets/<server_id>_logo.png
  //   2) Create its bot page (e.g. server2.html)
  //   3) Add a new object to RP_SERVERS below — index.html automatically adjusts the layout!
  const RP_SERVERS = [
    {
      id: "ng-georgia",
      name: "NG Georgia",
      tagline: "GTA 5 RP · ოფიციალური კანონმდებლობა, წესები და აუდიო ბოტი „გიორგი“",
      logo: "assets/ng_logo.png",
      href: "ng.html",
      accent: "#2ee6d6",
      badge: "🟢 აქტიური · 96 დოკუმენტი · 12 მენიუ",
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
    //   badge: "🟢 აქტიური",
    //   live: true
    // }
  ];

  global.RP_SERVERS = RP_SERVERS;

  // Community / Creators Discord promo banner displayed on the main hub (index.html)
  // Easily editable by collaborators: change url, title, description, or set logo: "assets/jamerrp_logo.png"
  global.RP_COMMUNITY_PROMO = {
    enabled: true,
    badge: "⚡ პროექტის შემქმნელები · DISCORD",
    name: "JamerRP Discord",
    description:
      "ეს პროექტი შექმნილია JamerRP-ის დისქორდის წევრების მიერ — შემოგვიერთდით ჩვენს ქომიუნითიში განახლებების, დახმარებისა და RP თამაშისთვის!",
    ctaText: "შემოგვიერთდი JamerRP-ზე →",
    url: "https://jamerrp.vercel.app/",
    logo: ""
  };
})(window);
