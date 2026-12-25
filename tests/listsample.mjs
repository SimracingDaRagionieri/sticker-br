// Liste di prova con nomi inventati (vedi tests/list-test.mjs).
export const LIST_40K = `La mia lista (1000 points)

Esercito Finto
Distaccamento Finto (3 Detachment Points)
Strike Force (2000 points)

Attached Units
Attached Unit 1

Capo Corazzato (115 points)
• Attached as: Leader (Character)
  • Warlord
  • 1x Pistolone
    1x Ascia Grande

Picchiatori (210 points)
• Attached as: Bodyguard
  • 6x Picchiatore
    • 6x Fucile Doppio
      6x Artiglio

Attached Unit 2

Meccanico (55 points)
• Attached as: Support (Character)
  • 1x Martello
    1x Attrezzi

Truppa (85 points)
• Attached as: Bodyguard (Battleline)
  • 9x Soldato
    • 9x Mannaia
      1x Lanciarazzi
      9x Pistola
  • 1x Sergente
    • 1x Artiglio
      1x Pistola


CHARACTERS

Picchiatori (235 points)
  • 6x Picchiatore
    • 6x Fucile Doppio
      6x Artiglio
    • Enhancement: Reliquia Finta


OTHER DATASHEETS

Camminatore (300 points)
  • 1x Cannone
    1x Piedi
  • Enhancement: Dono Finto (Upgrade)

Exported with App Version: v1.0.0 (1), Data Version: v1
`;
export const LIST_TOW = `===
La mia orda [2000 pts]
Warhammer: The Old World, Orde Finte, Grand Army
===

++ Characters [265 pts] ++

Capo Finto [265 pts]
- Hand weapon
- Great weapon
- Full plate armour
- General
- Bestia Finta
- Spada del Tuono

++ Core Units [1735 pts] ++

20 Guerrieri Finti [160 pts]
- Hand weapons, shields
- Thrusting spears
- Standard bearer

20 Guerrieri Finti [1575 pts]
- Hand weapons
- Shields [20 pts]

---
Created with "Costruttore Finto"
`;
if (process.argv[2]) console.log(process.argv[2] === 'tow' ? LIST_TOW : LIST_40K); // per tests/ui-lista-test.py
