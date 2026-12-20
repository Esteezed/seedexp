# Usage de l'IA

**Les agents.** Claude Code, un seul agent dans une session cloud, a écrit le code, les tests et le README : tous les commits, sauf le cadrage, les empreintes et une fusion. Il a aussi rédigé ce fichier, DECISIONS.md et NEXT.md à ma demande. J'ai écrit le cadrage, relu et décidé. Mistral est le modèle de l'application, pas un agent de code.

**Le cadre, posé avant la première ligne de code.** Le premier commit contient :
- le cadrage (`docs/PROMPT_DEPART.md`) ;
- les maquettes ;
- les règles d'accès (`db/acces.sql`), déjà testées ;
- `CLAUDE.md` et ses onze règles non négociables ;
- les corrigés de l'évaluation. Claude a préparé ceux de m-010 et m-011 pendant le cadrage. J'ai annoté m-003 moi-même, puis je l'ai corrigé avec Claude.

**Les garde-fous.**
- `.claude/settings.json` interdit à l'agent de modifier les règles d'accès, les corrigés et les tests d'accès. Il demande mon accord avant un appel payant ou un `git push`.
- Un script pourrait contourner ce blocage. `npm run check` compare donc l'empreinte de ces fichiers, et moi seul peux la recalculer.
- Le travail est découpé en dix étapes, avec quatre arrêts pour relecture.
- Une règle d'accès commence par un test qui échoue. `test/authz/` est verrouillé depuis la relecture de l'étape 2.

**Ce que la relecture a attrapé.** Les tests passaient, mais des écrans ne servaient pas l'utilisateur :
- « Fait » au lieu de « prise en compte » ;
- « Corriger » et « Compléter » qui se recoupaient ;
- des barres sans légende ;
- le choix « tout le compte rendu », hors de l'écran ;
- des sujets répétés dans « Partagé avec moi ».

Trois erreurs de l'agent sont notées dans `docs/journal-agent.md`, dont deux explications fausses données avant de relire le code. La leçon : les tests vérifient le code, et seule une personne vérifie l'usage.
