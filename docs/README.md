# Documentation du dépôt

Ces documents sont des repères pour les mainteneurs et les assistants de code. Les inventaires et guides décrivent le comportement présent dans le dépôt ; les documents d'étude datés distinguent explicitement leurs propositions. Le code et `manifest.json` restent la source de vérité.

- [Audit complet (4 décembre 2026)](AUDIT_PLUGIN_2026-12-04.md) — état des lieux, constats vérifiés, plan de refactorisation et suivi point par point (remplace `AUDIT_PLUGIN_2026-12-02.md`, conservé pour l’historique).
- [Astuces et pièges de code](ASTUCES_CODE.md) — mémo court des solutions pratiques Obsidian/QPS (`Scope` pour `Échap`, `inputMode` mobile, `Menu` synchrone, tests/mocks).
- [Export vers un autre coffre](EXPORT_VERS_COFFRE.md) — règles et parcours de l’export desktop de plugins/QPS (`src/vault_export.ts`).
- [Changements futurs](CHANGEMENTS_FUTURS.md) — travaux différés et ordre de mise en œuvre.
- [Inventaire des fonctionnalités](FONCTIONNALITES.md) — capacités exposées et différences desktop/mobile.
- [Guide pour agents IA](GUIDE_AGENT_IA.md) — contraintes de plateforme, invariants de données, zones à risque et vérifications.
- [Démarrage et diagnostic QPS](DEMARRAGE_QPS.md) — étapes, sauvegarde conditionnelle, variable console et différence entre mesures à chaud et à froid.
- [Tests](TESTS.md) — scripts de régression et vérifications manuelles.
- [Informations sur les plugins](Informations%20sur%20les%20plugins.md) — scorecards Obsidian, projets comparables, options à étudier et références de code.

Référence vérifiée le 4 décembre 2026 avec le manifest `9.5.0` (`minAppVersion` `1.5.7`). Actualiser les documents quand un changement modifie le comportement décrit. Les anciens plans de refonte et listes de corrections ponctuelles ont été retirés, car ils ne décrivaient plus l’état courant.
