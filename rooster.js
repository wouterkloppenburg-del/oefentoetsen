// Leerplanning (uit "toetsrooster q2.docx"). Mag met de hand bewerkt worden.
// - datum: JJJJ-MM-DD (lokale tijd)
// - leren:    vakken om die dag te leren/oefenen
// - toets:    echte toets op die dag
// - herhalen: vakken om (na de toets) te herhalen
// - notitie:  optioneel extra tekstje
// Vaknamen = namen van de vakmappen (hoofdletters maken niet uit).
window.ROOSTER = {
  titel: "Jouw leerplanning",
  weken: [
    { titel: "Week 1 – De basis leren",       van: "2026-11-28", tot: "2026-12-04" },
    { titel: "Week 2 – Herhalen en oefenen",  van: "2026-12-05", tot: "2026-12-10" },
    { titel: "Week 3 – Toetsweek",            van: "2026-12-11", tot: "2026-12-17" }
  ],
  dagen: [
    { datum: "2026-11-28", leren: ["Duits", "Geschiedenis"] },
    { datum: "2026-11-29", leren: ["Natuurkunde", "Frans"] },
    { datum: "2026-11-30", leren: ["Wiskunde", "Latijn"] },
    { datum: "2026-12-01", leren: ["Beeldende vorming", "Duits"] },
    { datum: "2026-12-02", leren: ["Geschiedenis", "Natuurkunde"] },
    { datum: "2026-12-03", leren: ["Frans", "Wiskunde"] },
    { datum: "2026-12-04", leren: ["Duits", "Beeldende vorming"] },

    { datum: "2026-12-05", leren: ["Latijn", "Geschiedenis"] },
    { datum: "2026-12-06", leren: ["Natuurkunde"] },
    { datum: "2026-12-07", leren: ["Wiskunde", "Latijn", "Frans"] },
    { datum: "2026-12-08", leren: ["Beeldende vorming", "Duits"] },
    { datum: "2026-12-09", leren: ["Natuurkunde", "Frans"] },
    { datum: "2026-12-10", leren: ["Duits", "Geschiedenis"], notitie: "laatste herhaling!" },

    { datum: "2026-12-11", toets: ["Duits", "Geschiedenis"], herhalen: ["Latijn"] },
    { datum: "2026-12-12", herhalen: ["Beeldende vorming"] },
    { datum: "2026-12-13", herhalen: ["Natuurkunde"] },
    { datum: "2026-12-14", toets: ["Natuurkunde"], herhalen: ["Frans"] },
    { datum: "2026-12-15", toets: ["Frans"], herhalen: ["Wiskunde"] },
    { datum: "2026-12-16", toets: ["Wiskunde"], herhalen: ["Latijn", "Beeldende vorming"] },
    { datum: "2026-12-17", toets: ["Latijn", "Beeldende vorming"] }
  ]
};
