# Journal des erreurs de l'agent

Une ligne par erreur corrigée : ce qui était faux, comment on l'a vu, ce qui a changé.

- 2026-12-19. Faux : j'ai expliqué la réponse tronquée de m-004 par un raisonnement caché du modèle, payé mais invisible. Vu : ta question sur la limite de tokens m'a fait mesurer la réponse. Elle contient 33 % de chiffres : le bloc des voix cite toutes les lignes de chaque voix, 3 254 numéros. Changé : explication corrigée. Borner ces listes est proposé, pas encore fait.
- 2026-12-19. Faux : j'ai dit que l'identifiant d'une ligne la protège d'une nouvelle analyse, et qu'une nouvelle analyse pouvait passer sur des lignes de l'IA déjà écrites. Vu : ta question « dans quel cas on fait une nouvelle extraction ? ». En relisant le code : la protection est un état de la ligne (signée, corrigée, faite, partagée ou remplacée), lu par `worker.item_is_free` et imposé par un déclencheur. Et une nouvelle analyse n'arrive qu'après un échec, qui n'a rien écrit. Changé : je relis le code avant d'expliquer un mécanisme.
