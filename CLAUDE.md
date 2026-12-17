# smartcooling.be: werkafspraken voor Claude

Statische site (HTML + CSS, geen build) op Netlify; de publish-map is de root van deze repo.
`/.claude/*` en `/CLAUDE.md` staan in `_redirects` op 404, zodat ze nooit online komen.

## Ontwerp-skills (in `.claude/skills/`)

- **hallmark** (Nutlope/hallmark, MIT, commit 04977e1): regels en een controle (`sloplint`) tegen een "door AI gemaakt" uiterlijk.
  Op smartcooling.be alleen `/hallmark audit <pad>` of een redesign met *polish* / *keep the layout* gebruiken:
  de huisstijl, teksten, formulieren en tracking blijven zoals ze zijn. Nooit een Hallmark-thema over de site leggen.
- **hairline-create** en **hairline-adopt** (lucasmarkes/hairline, MIT, commit 034f4bf): isometrische lijnfiguren
  die op de muis reageren, als één HTML-bestand zonder afhankelijkheden. Bedoeld voor eigen figuren, bv. bij de
  vier stappen op de startpagina (plaatsbezoek, offerte, plaatsing, onderhoud).

Toon Ekrem altijd eerst een voorbeeld voordat iets op de site verandert.

Bijwerken van een skill: de map vervangen door de nieuwste versie uit de bronrepo en de commit hierboven aanpassen.
