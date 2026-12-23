# Pepper copy comparison

Run from the Pepper root with Node 22.17 or newer. This standalone experiment reads six completed projects from the sibling thumbnail_decoupled/projects.db in read-only mode. No Pepper draft or project record is updated.

- Run `node tools/thumbnail/copy-test/run.mjs` for an offline practice review. It compares a hand-written Digitain example with the saved project.
- For a paid test, put OPENAI_API_KEY in the ignored root file .env.thumbnail-copy.local. The file takes precedence over the process environment key. Keep the key out of browser variables.
- Run `node --use-system-ca tools/thumbnail/copy-test/run.mjs pilot` to send the Digitain transcript to all three models. Run `node --use-system-ca tools/thumbnail/copy-test/run.mjs full` for all six clips, up to 18 requests total with unchanged inputs. A paid run sends the transcript, format, company, speaker and role to OpenAI with store disabled. Review permission to use client material first.
- Open the corresponding preview.html, pilot.html or full.html in output/thumbnail-copy. Reports contain transcripts and the model key for each answer. Keep the folder private. Model names are hidden in the interface until the reveal. Votes are saved in the current browser where available. Export the review notes after revealing.

## Exhibitor headline test

Run `node --use-system-ca tools/thumbnail/copy-test/run.mjs headlines playtech` or substitute `digitain`. This makes one GPT-5.4 mini request for that clip using the same exhibitor brief as Pepper, unless already cached. The review shows three options with the fixed company and event credit. Open headlines-mini-playtech.html or headlines-mini-digitain.html in output/thumbnail-copy. The pilot and full commands above remain separate historical comparisons.

## How to choose

Read each set together. Could you swap another supplier into the copy without changing the story? Does the subtitle add a fact? Does the description explain why a buyer or operator should care? Reject unsupported claims even if the writing is strong. Check the transcript directly. Matching excerpts help locate evidence but do not prove the interpretation. Use the notes for repairs, omissions and factual errors. Choose a winner separately for each category or reject all options.

The reference is saved work that may include human edits. Chapters and decorative bullets are excluded. All three models use the same new editorial prompt, low reasoning effort and one answer per clip. This project has access to GPT-5.4 mini, GPT-6 Luna and GPT-6.2 Sol. The original GPT-5 mini default was unavailable, so the saved copy is the only historical baseline. The experiment does not rerun the old pipeline. Treat six examples as a pilot. Confirm a close result on fresh clips before choosing a production default.

Results are cached by the full request. Changing the prompt or settings creates new paid requests. Failures stop without substituting a different model. Reported USD uses standard input and output rates from the model pages, ignoring cache adjustments. Verify current rates before a larger run.
