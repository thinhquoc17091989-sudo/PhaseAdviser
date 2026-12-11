# codegeist-phase-advisor/evidence/fact-extraction

```mermaid
flowchart TD
  ContextActions[Context actions]
  ForgeLlm[[Forge LLMs]]
  %% type: Forge function, @forge/llm chat plus quote check in code
  FactExtractor[Fact extractor]
  %% type: Forge function, pure code
  EntityClassifier[Entity classifier]
  %% type: Forge function, pure code
  EdgeBuilder[Edge builder]
  ContextActions -->|page prose (deferred)| FactExtractor
  FactExtractor -->|extraction prompts (deferred)| ForgeLlm
  FactExtractor -->|validated facts, entity mentions (deferred)| EntityClassifier
  EntityClassifier -->|blocks, constraint chips (deferred)| EdgeBuilder
```

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| ContextActions |  |  | approved | - |
| ForgeLlm |  |  | approved | - |
| FactExtractor | Extracts quote-checked facts from Confluence prose with the Forge LLM; deferred, model.json provides the architecture | R26 R27 | approved | - |
| EntityClassifier | Classifies entities into blocks and constraint chips; deferred, model.json provides block types | R38 | approved | - |
| EdgeBuilder | Builds edges from structured links and quoted relationships; deferred, model.json provides edges with verbs | R40 | approved | - |
