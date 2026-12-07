Thoroughness: very thorough.

Repository: /Users/ben/Desktop/repos/observer.to

Task: Find every place where file contents, user-saved data, sensor logs, catalogs, business names, device names, web content, or other untrusted text is interpolated into an LLM prompt, system message, or model request.

Look especially at:
- server/src/businessLookup.ts
- server/src/enrichment/
- shared/enrichment.ts
- AskBox, AnchorPrompt, any chat/LLM calls
- DeepSeek usage
- Any "saved files" that get read and sent to a model (sensor files, catalogs, logs, site reports, findings archives)
- Tests related to prompt injection (enrichment.test.ts)

For each finding return:
1. File path and line numbers
2. What untrusted data enters the prompt
3. Whether it is delimited, sanitized, or treated as data vs instructions
4. Concrete injection risks (e.g. attacker-controlled SSID, business name, webpage, uploaded file, log line)
5. Existing defenses that already work
6. Gaps that should be patched without changing product behavior

Also note any second-order injection: model output later executed, rendered as HTML, used as URLs, SQL, or shell.

Return a structured report. Do not modify files.

Search the repo for every path where untrusted text is placed into an LLM prompt or model request, starting with the files named.