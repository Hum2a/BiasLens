"""Records what the archived 2025 scorer does (PRJ-6132). Not used in production.

  git show legacy-2025-archive:server/article_analyser.py > <dir>/article_analyser.py
  git show legacy-2025-archive:server/main.py > <dir>/legacy_main.py
  pip install nltk==3.10.4 && python -m nltk.downloader vader_lexicon
  python scripts/legacy/golden.py <dir> fixtures/legacy/inputs.json fixtures/legacy/golden.json

spaCy, dotenv and requests are replaced with empty modules: the scoring path never uses them.
"""
import ast, json, os, sys, types

for name in ("spacy", "dotenv", "requests"):
    sys.modules[name] = types.ModuleType(name)
sys.modules["spacy"].load = lambda name: None
sys.modules["dotenv"].load_dotenv = lambda *a, **k: False
import nltk

nltk.download = lambda *a, **k: True
folder, source, target = sys.argv[1:4]
sys.path.insert(0, folder)
import article_analyser as old

# main.py runs the whole pipeline on import, so take only its pure function.
tree = ast.parse(open(os.path.join(folder, "legacy_main.py"), encoding="utf8").read())
scope = {}
exec(compile(ast.Module([n for n in tree.body if isinstance(n, ast.FunctionDef)], []), "legacy_main", "exec"), scope)

cases = json.load(open(source, encoding="utf8"))
scoring = []
for c in cases["scoring"]:
    text = f"{c.get('title', '')} {c.get('description', '')}"
    tone = old.analyze_sentiment(text)
    scoring.append({**c, "expected": {"contentBias": old.calculate_bias_score(text), "bias": old.determine_political_bias(c), "tone": tone["label"], "compound": tone["score"]}})
parsing = [{**c, "expected": scope["normalize_articles"](c["source"], c["articles"])} for c in cases["parsing"]]
json.dump({"archive": "legacy-2025-archive", "nltk": nltk.__version__, "scoring": scoring, "parsing": parsing}, open(target, "w", encoding="utf8", newline="\n"), indent=2, ensure_ascii=False)
print(len(scoring), len(parsing))
