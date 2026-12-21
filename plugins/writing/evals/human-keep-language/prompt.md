---
tags: [human]
max_turns: 10
timeout_seconds: 300
allowed_tools: [Read, Skill]
---

/writing:human para Slack:

Hola a todos, quería comentaros que después de revisar con calma el problema de los tests que fallan de forma intermitente en la pipeline, parece que la causa es que dos tests comparten el mismo puerto y a veces se ejecutan a la vez. He preparado un cambio para que cada test use un puerto libre, y en cuanto alguien lo revise lo puedo mergear. Os mantendré informados.
