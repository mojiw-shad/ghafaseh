# Dictionary Data Sources & Licenses (`dict-en-fa@20261129`)

Ghafaseh does **not** use any commercial, scraped, or AI-generated dictionary data.
All offline English-to-Persian entries are built reproducibly via `scripts/build-dict.py` from:

1. **Semnan University English-Persian Word Database**
   - Repository: https://github.com/semnan-university-ai/English-Persian-Word-Database
   - License: **Apache License 2.0**
   - Usage: Parsed, Persian orthography normalized (`ي→ی`, `ك→ک`, diacritics removed), and sharded into prefix JSON files.

2. **Ghafaseh Curated High-Frequency Core**
   - License: **CC0-1.0 / MIT**
   - Usage: Top literary/everyday English headwords with POS tags (`noun`, `verb`, `adj`, `adv`), IPA transcriptions, irregular forms, and common idioms.

Total indexed words: **13,961**  
Total indexed phrases: **4,044**  
Core pre-cached words: **5,000**  
Prefix shards: **203**
