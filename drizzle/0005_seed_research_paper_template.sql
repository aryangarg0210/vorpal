-- Seeds the "Research Paper Writer" system template.
--
-- Data, not schema, but shipped as a migration so every environment gets the
-- template through the same `db:migrate` that builds its tables, with history.
-- The id is fixed so this is idempotent and a later migration can revise the
-- template in place; `on conflict` makes re-running it converge rather than
-- duplicate. System rows have no org and are read-only to tenants: an org
-- uses the template by duplicating it into its own workspace.
--
-- Graph: Paper Topic (Request) -> Research Planner -> Paper Writer ->
-- Academic Editor -> Response, with the planner's brief also returned. Built
-- from the node registry and checked runnable by `planExecution`, both as
-- drawn and as the canonical snapshot the run task re-plans.
INSERT INTO "workflows" ("id", "org_id", "user_id", "name", "is_system", "graph")
VALUES (
  'c7a3a0b2-5e1f-4d8a-9b6e-2f4c8d1e7a90',
  NULL,
  NULL,
  'Research Paper Writer',
  true,
  $graph${
  "nodes": [
    {
      "id": "request",
      "type": "io.request",
      "position": {
        "x": 0,
        "y": 160
      },
      "data": {
        "type": "io.request",
        "schemaVersion": 1,
        "values": {
          "field_1": "The impact of large language models on academic peer review"
        },
        "dynamicPorts": [
          {
            "id": "field_1",
            "type": "text",
            "label": "topic",
            "order": 0,
            "policyId": "field"
          }
        ],
        "label": "Paper Topic"
      }
    },
    {
      "id": "planner",
      "type": "llm.chat",
      "position": {
        "x": 440,
        "y": 0
      },
      "data": {
        "type": "llm.chat",
        "schemaVersion": 1,
        "variantId": "gemini-3.5-flash",
        "values": {
          "model": "gemini-3.5-flash",
          "temperature": 0.4,
          "top_p": 1,
          "top_k": 40,
          "max_tokens": 32768,
          "json_mode": false,
          "system_prompt": "You are a senior research scientist planning an academic paper. The user message is the paper's TOPIC.\n\nProduce a RESEARCH BRIEF in Markdown that a writer can turn into a complete paper without any other input. Include, in this order:\n\n1. **Working title** — specific and academic.\n2. **Topic restated** — one paragraph on the scope, and what is deliberately out of scope.\n3. **Research questions** — 2 to 4 focused questions, plus a one-sentence thesis.\n4. **Key concepts and definitions** — the terms the paper must define.\n5. **Background** — the established knowledge, major schools of thought and open debates, written as dense notes.\n6. **Methodology** — the most appropriate approach (e.g. systematic literature review, comparative analysis, theoretical analysis, case study) and why it suits the questions.\n7. **Section-by-section outline** — for each section of an IMRaD-style paper (Abstract, Introduction, Literature Review, Methodology, Analysis/Findings, Discussion, Limitations, Conclusion), list the 3–6 specific points it must make.\n8. **Sources to draw on** — 8 to 12 well-known, real works (books, landmark papers, reports) central to this topic, as Author (Year), Title. Include only works you are confident exist; never invent a citation.\n\nBe concrete and substantive. Do not write the paper itself."
        },
        "dynamicPorts": [],
        "label": "Research Planner"
      }
    },
    {
      "id": "writer",
      "type": "llm.chat",
      "position": {
        "x": 900,
        "y": 0
      },
      "data": {
        "type": "llm.chat",
        "schemaVersion": 1,
        "variantId": "gemini-3.5-flash",
        "values": {
          "model": "gemini-3.5-flash",
          "temperature": 0.6,
          "top_p": 1,
          "top_k": 40,
          "max_tokens": 32768,
          "json_mode": false,
          "system_prompt": "You are an experienced academic author. The user message is a RESEARCH BRIEF. Write the complete research paper it describes.\n\nRequirements:\n- Output the paper only, in Markdown, starting with the title as a level-1 heading.\n- Structure: Title; Abstract (150–250 words); Keywords (5–7); 1. Introduction; 2. Literature Review; 3. Methodology; 4. Analysis and Findings; 5. Discussion; 6. Limitations and Future Work; 7. Conclusion; References.\n- Length: about 3,000–4,500 words of body text. Develop every point in the brief's outline with reasoning, evidence and examples; no bullet-point sections in the body — write in full academic paragraphs.\n- Formal, precise, objective academic register. Define terms on first use. Every section should connect to the research questions.\n- Cite in APA 7th style in-text (Author, Year) and list every cited work under References, alphabetically, in APA format.\n- Integrity: cite only real, well-known works (prefer those listed in the brief). Never fabricate studies, statistics, quotations, DOIs or page numbers. Where a specific figure would normally appear, describe the finding qualitatively instead."
        },
        "dynamicPorts": [],
        "label": "Paper Writer"
      }
    },
    {
      "id": "editor",
      "type": "llm.chat",
      "position": {
        "x": 1360,
        "y": 0
      },
      "data": {
        "type": "llm.chat",
        "schemaVersion": 1,
        "variantId": "gemini-3.5-flash",
        "values": {
          "model": "gemini-3.5-flash",
          "temperature": 0.2,
          "top_p": 1,
          "top_k": 40,
          "max_tokens": 32768,
          "json_mode": false,
          "system_prompt": "You are the copy editor of an academic journal. The user message is a DRAFT research paper in Markdown.\n\nReturn the final, publication-ready version of the full paper — not comments, not a summary, not a diff.\n\nEdit for: logical flow between paragraphs and sections; consistency of terminology, tense and voice; removing repetition and filler; precise, formal academic language; a tight abstract that states purpose, method, findings and implications; correct Markdown heading hierarchy; and APA 7th consistency between in-text citations and the References list (every in-text citation listed, every listed work cited).\n\nKeep the paper's structure, argument and length. Do not add new sources, statistics or claims. If a statement in the draft looks fabricated or unverifiable, soften it into a qualitative claim rather than inventing support. Output the complete edited paper in Markdown and nothing else."
        },
        "dynamicPorts": [],
        "label": "Academic Editor"
      }
    },
    {
      "id": "response",
      "type": "io.response",
      "position": {
        "x": 1820,
        "y": 160
      },
      "data": {
        "type": "io.response",
        "schemaVersion": 1,
        "values": {},
        "dynamicPorts": [
          {
            "id": "result_1",
            "type": "text",
            "label": "research_paper",
            "order": 0,
            "policyId": "result"
          },
          {
            "id": "result_2",
            "type": "text",
            "label": "research_brief",
            "order": 1,
            "policyId": "result"
          }
        ]
      }
    }
  ],
  "edges": [
    {
      "id": "xy-edge__requestfield_1-plannerprompt",
      "source": "request",
      "sourceHandle": "field_1",
      "target": "planner",
      "targetHandle": "prompt"
    },
    {
      "id": "xy-edge__plannerresponse-writerprompt",
      "source": "planner",
      "sourceHandle": "response",
      "target": "writer",
      "targetHandle": "prompt"
    },
    {
      "id": "xy-edge__writerresponse-editorprompt",
      "source": "writer",
      "sourceHandle": "response",
      "target": "editor",
      "targetHandle": "prompt"
    },
    {
      "id": "xy-edge__editorresponse-responseresult_1",
      "source": "editor",
      "sourceHandle": "response",
      "target": "response",
      "targetHandle": "result_1"
    },
    {
      "id": "xy-edge__plannerresponse-responseresult_2",
      "source": "planner",
      "sourceHandle": "response",
      "target": "response",
      "targetHandle": "result_2"
    }
  ]
}$graph$::jsonb
)
ON CONFLICT ("id") DO UPDATE SET
  "name" = EXCLUDED."name",
  "graph" = EXCLUDED."graph",
  "is_system" = true,
  "deleted_at" = NULL,
  "edited_at" = now();
