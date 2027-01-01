"""Local support-page selection, retrieval and question suggestions.

No extra model calls and no store-specific rules: everything here works from
page structure, generic support vocabulary and the text a store publishes.
"""
import html
import json
import math
import re
from collections import Counter
from datetime import date, timedelta
from urllib.parse import urlsplit


TOPICS = (
    {"shipping", "delivery", "deliver", "delivered", "deliveries", "arrive", "dispatch", "shipment", "ship", "transit"},
    {"return", "returns", "returned", "refund", "refunds", "refunded", "exchange", "exchanges", "exchanged", "swap"},
    {"payment", "pay", "payments", "cash", "cod"},
    {"cancel", "cancellation", "cancelling", "canceling", "cancelled", "cancellations"},
    {"sale", "sales", "discount", "discounted", "promotion", "promotional", "clearance"},
    {"booking", "appointment", "reservation", "book"},
    {"subscription", "plan", "billing", "renewal"},
    {"track", "tracking", "parcel", "package", "delayed", "lost", "late"},
    {"wrong", "incorrect", "damaged", "defective", "faulty", "broken", "missing"},
    {"warranty", "guarantee", "guaranteed"},
    {"size", "sizes", "sizing", "fit", "fits", "measurements"},
    {"international", "internationally", "abroad", "overseas", "worldwide", "customs", "duties", "country", "countries"},
    {"custom", "customized", "customised", "personalized", "personalised", "engraved"},
    {"fee", "fees", "cost", "costs", "charge", "charges", "free", "price", "rate", "rates"},
    {"change", "edit", "modify", "address"},
)
STOP_WORDS = set(
    "how what when where which who why does do did are is was be been the a an i my me we our you your it its to of for "
    "can could would will should with long take about if in on at and or but not no this that there have has had get got "
    "any some from by as so just please want need much many more than then them they their he she here am".split()
)
# Lets "Germany" find a store's "Europe" rule without knowing any store.
_EUROPE = set(
    "austria belgium bulgaria croatia cyprus czechia denmark estonia finland france germany greece hungary ireland italy "
    "latvia lithuania luxembourg malta netherlands poland portugal romania slovakia slovenia spain sweden".split()
)
_PLACES = _EUROPE | set(
    "usa uk canada australia norway switzerland india pakistan japan china singapore brazil mexico uae dubai "
    "zealand america asia africa".split()
)


def usable_source(text):
    """Reject explicit instruction overrides; the system prompt remains the boundary.

    This deliberately conservative check also covers previously stored sessions.
    It is not a general semantic detector for every possible injection.
    """
    return not re.search(
        r"(?:ignore|disregard|override|forget)\s+(?:(?:all|any|the|your|previous|prior|above|system)\s+){0,4}"
        r"(?:rules|instructions|prompts?)\b|(?:system|developer)\s*(?:message|prompt)\s*:", text, re.I,
    )


# ---- Which pages are worth reading -------------------------------------------

def page_priority(url):
    path = urlsplit(url).path.lower()
    if re.match(r"/(?:blogs?|news|guides|customers|projects)/", path) or re.search(r"privacy|cookie|wholesale", path):
        return 9
    groups = (
        r"faq|frequently|shipping|delivery|return|refund|exchange|cancell",
        r"help|support|customer-(?:care|service)|payment|warranty|guarantee|siz(?:e|ing)|booking|reservation|subscription|how-to|instructions",
        r"/products(?:/|\.json)|/product/|services|pricing|menu",
        r"contact|terms|guide",
        r"about",
    )
    return next((i for i, pattern in enumerate(groups) if re.search(pattern, path)), 9)


def page_kind(page):
    """How authoritative a page is for store-wide rules."""
    if page.get("kind"):
        return page["kind"]
    path = urlsplit(page.get("url", "")).path.lower()
    if "/products/" in path or "/product/" in path or path.endswith("/collections/all"):
        return "product"
    return "policy" if page_priority(page.get("url", "")) <= 1 or "/policies/" in path else "page"


# Hosted help centres. Only these, or a help subdomain of the store's own
# domain, are ever read away from the store itself.
_HELP_PROVIDERS = (
    "gorgias.help", "zendesk.com", "helpscoutdocs.com", "intercom.help", "freshdesk.com", "reamaze.com",
    "richpanel.com", "kustomer.help", "helpjuice.com", "document360.io", "crisp.help", "tawk.help", "hubspotpagebuilder.com",
)


def is_help_centre(host, store_host):
    host, store = (host or "").lower(), re.sub(r"^www\.", "", (store_host or "").lower())
    if not host or host == store_host:
        return False
    if any(host.endswith("." + provider) for provider in _HELP_PROVIDERS):
        return True
    return host.endswith("." + store) and bool(re.match(r"(?:help|support|faqs?|care|docs)\b", host))


def embedded_help_feeds(body):
    """Public Q&A feeds of help centres that a page loads with a script."""
    return [f"https://help-center.gorgias.help/api/help-centers/{uid}/questions" for uid in
            dict.fromkeys(re.findall(r"data-gorgias-help-center-uid=[\"']([A-Za-z0-9_-]{4,40})[\"']", body))][:2]


def help_feed(url):
    """A help centre's own public article feed, when its provider has one."""
    parts = urlsplit(url)
    locale = re.match(r"/hc/([a-z]{2}(?:-[a-z]{2})?)\b", parts.path, re.I)
    if parts.hostname.endswith(".zendesk.com") or parts.path.startswith("/hc"):
        return f"https://{parts.hostname}/api/v2/help_center/{(locale[1] if locale else 'en-us').lower()}/articles.json?per_page=100"
    return None


def feed_articles(body):
    """(title, html, url or None) from a Gorgias or Zendesk feed."""
    try:
        data = json.loads(body)
        if isinstance(data.get("questions"), list):
            rows = [(q.get("question"), q.get("answer"), None) for q in data["questions"]]
        else:
            rows = [(a.get("title"), a.get("body"), a.get("html_url")) for a in data.get("articles") or [] if not a.get("draft")]
        return [(t.strip()[:160], b, u) for t, b, u in rows if isinstance(t, str) and isinstance(b, str) and t.strip()]
    except (ValueError, AttributeError, TypeError):
        return []


def structured_faq(body):
    """Questions and answers a page publishes as schema.org FAQPage data."""
    result = []

    def walk(node):
        if isinstance(node, list):
            for child in node:
                walk(child)
        elif isinstance(node, dict):
            answer = node.get("acceptedAnswer")
            answer = answer[0] if isinstance(answer, list) and answer else answer
            if isinstance(node.get("name"), str) and isinstance(answer, dict) and isinstance(answer.get("text"), str):
                plain = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", answer["text"]))).strip()
                result.append(f"{html.unescape(node['name']).strip()}\n{plain}")
            for child in node.values():
                walk(child)

    for block in re.findall(r"<script[^>]+application/ld\+json[^>]*>(.*?)</script>", body, re.S | re.I)[:20]:
        if "acceptedAnswer" in block:
            try:
                walk(json.loads(block))
            except (ValueError, RecursionError):
                continue
    return list(dict.fromkeys(result))[:60]


# ---- Retrieval ---------------------------------------------------------------

def _normalise(text):
    text = re.sub(r"\bU\.?S\.?(?:A\.?)?(?![a-zA-Z])|\bunited states(?: of america)?\b", " usa ", text)
    text = re.sub(r"(?i)\bunited states(?: of america)?\b", " usa ", text)
    return re.sub(r"(?i)\bU\.?K\.?(?![a-zA-Z])|\bunited kingdom\b|\bgreat britain\b|\bengland\b", " uk ", text).lower()


def _stem(word):
    for suffix in ("ings", "ing", "ies", "ed", "es", "s"):
        if word.endswith(suffix) and len(word) - len(suffix) >= 3:
            return word[:-len(suffix)] + ("y" if suffix == "ies" else "")
    return word


def _tokens(text):
    return re.findall(r"[^\W_]{2,}", _normalise(text))


# "Only one of my two hats arrived" describes a part-delivered order without
# using any word a store's "missing item" or "sent separately" article uses.
_PART_ARRIVED = re.compile(
    r"\b(?:only|just)\b[^.?!]{0,30}\b(?:one|1|two|part|some|half|received?|got|arrived|came)\b|"
    r"\b(?:one|part|half|rest|other|some)\b[^.?!]{0,40}\b(?:missing|never|not|didn'?t|hasn'?t|isn'?t|wasn'?t)\b", re.I)


_WAITING = re.compile(r"\btracking\b.*n.?t\b|n.?t (?:been )?(?:arrived|come|shipped|updated|delivered|received)|where.{0,12}\border\b|still waiting|no updates?\b", re.I)


def situation(question):
    """"part" of an order arrived, still "waiting" for one, or "" for anything else."""
    if _PART_ARRIVED.search(question) and re.search(r"order|arriv|receiv|deliver|got|came|parcel|package", question, re.I):
        return "part"
    return "waiting" if _WAITING.search(question) else ""


def _query_terms(question):
    """Stem -> weight. Synonyms count for less than the customer's own words."""
    words = set(_tokens(question)) - STOP_WORDS
    weights = {}
    if situation(question) == "part":
        weights.update({_stem(w): 0.9 for w in ("missing", "item", "separately", "incomplete", "multiple", "packages", "split")})
    if situation(question) == "waiting":
        weights.update({_stem(w): 0.6 for w in ("delayed", "arrived", "reshipment", "transit", "updates")})
    for topic in TOPICS:
        if topic & words:
            weights.update({_stem(w): 0.45 for w in topic})
    if words & _PLACES:
        weights.update({w: 0.5 for w in ("international", "worldwide", "countr")})
    if words & _EUROPE:
        weights.update({"eu": 0.8, "europe": 0.8, "european": 0.8})
    weights.update({_stem(w): max(1.0, weights.get(_stem(w), 0)) for w in words})
    return weights


def relevance(question, text):
    words = {w for w in re.findall(r"[a-z]{3,}", question.lower())} - STOP_WORDS
    expanded = words | set().union(*(topic for topic in TOPICS if topic & words))
    present = set(re.findall(r"[a-z]{3,}", text.lower()))
    return 3 * len(words & present) + len(expanded & present)


def split_passages(text, limit=1200):
    """Sections with their heading ancestry; FAQ questions start a new one."""
    sections, headings, current, has_body = [], [], [], False

    def flush():
        if has_body:
            sections.append("\n".join(current))

    for line in text.splitlines():
        heading = re.match(r"^(#{1,6})\s+\S", line)
        question = not heading and line.endswith("?") and 12 <= len(line) <= 160
        if heading or question:
            # A question directly under another heading belongs to it.
            flush()
            if heading:
                level = len(heading[1])
                headings = [(n, h) for n, h in headings if n < level] + [(level, line)]
                current, has_body = [h for _, h in headings], False
            else:
                current, has_body = [h for _, h in headings] + [line], False
            continue
        while len(line) > limit:  # one flattened line (older sessions)
            flush()
            sections.append("\n".join([h for _, h in headings] + [line[:limit]]))
            line, current, has_body = line[limit - 200:], [h for _, h in headings], False
        if has_body and sum(map(len, current)) + len(line) > limit:
            flush()
            current = [h for _, h in headings]
        current.append(line)
        has_body = True
    flush()
    return sections


_KIND_WEIGHT = {"policy": 1.25, "help": 1.25, "page": 1.0, "product": 0.7}


def rank_passages(question, pages, previous=""):
    """Every passage of every page, best evidence first: [(score, page_index, order, text)]."""
    entries = []
    for index, page in enumerate(pages):
        title = Counter(_stem(w) for w in _tokens(page["title"]))
        for order, text in enumerate(split_passages(page["text"])):
            entries.append((index, order, text, title, Counter(_stem(w) for w in _tokens(text))))
    if not entries:
        return []
    found = Counter(term for entry in entries for term in set(entry[4]) | set(entry[3]))
    average = sum(sum(e[4].values()) for e in entries) / len(entries) or 1
    query = {term: weight * 0.4 for term, weight in _query_terms(previous).items()} if previous else {}
    for term, weight in _query_terms(question).items():
        query[term] = max(weight, query.get(term, 0))
    ranked = []
    for index, order, text, title, counts in entries:
        length, score = sum(counts.values()), 0.0
        for term, weight in query.items():
            frequency = counts[term]
            if not frequency and not title[term]:
                continue
            idf = math.log(1 + (len(entries) - found[term] + 0.5) / (found[term] + 0.5))
            score += weight * idf * (frequency * 2.2 / (frequency + 1.2 * (0.25 + 0.75 * length / average))
                                     + (1.2 if title[term] else 0))
        ranked.append((score * _KIND_WEIGHT.get(page_kind(pages[index]), 1.0), index, order, text))
    return sorted(ranked, key=lambda r: (-r[0], r[1], r[2]))


def select_evidence(question, pages, limit, previous=""):
    """[(page, text)] within limit characters, best page first, page order kept inside each."""
    ranked = rank_passages(question, pages, previous)
    if ranked and ranked[0][0] > 0:
        floor = ranked[0][0] * 0.12
        ranked = [r for r in ranked if r[0] >= floor]
    else:
        # A greeting or another language: fall back to the store's main policies.
        ranked = [r for r in ranked if page_kind(pages[r[1]]) in ("policy", "help")] or ranked
    chosen, order, used, seen, products = {}, [], 0, set(), 0
    for score, index, position, text in ranked:
        # Stores often publish the same policy twice; send each long line once.
        text = "\n".join(line for line in text.splitlines() if len(line) < 60 or line not in seen)
        key = re.sub(r"\W+", "", text.lower())
        product = page_kind(pages[index]) == "product"
        # Product templates repeat the same blurb: once is evidence, five times is noise.
        if key in seen or used + len(text) > limit or (product and products >= 8):
            continue
        seen.add(key)
        seen.update(line for line in text.splitlines() if len(line) >= 60)
        products += product
        used += len(text) + 1
        if index not in chosen:
            chosen[index] = []
            order.append(index)
        chosen[index].append((position, text))
    result = []
    for index in order:
        lines = []
        for _, text in sorted(chosen[index]):
            # Headings repeated by neighbouring passages add nothing.
            lines += [line for line in text.splitlines() if not (line.startswith("#") and line in lines)]
        result.append((pages[index], "\n".join(lines)))
    return result


def relevant_excerpt(question, text, limit):
    """The passages of one page that matter most, in page order."""
    if limit <= 0:
        return ""
    if len(text) <= limit:
        return text
    sections = split_passages(text, min(1200, limit))
    ranked = sorted(enumerate(sections), key=lambda item: -relevance(question, item[1]))
    chosen, used = [], 0
    for index, section in ranked:
        if used + len(section) + 1 <= limit:
            chosen.append((index, section))
            used += len(section) + 1
    return "\n".join(section for _, section in sorted(chosen))


def compact_page(text, limit):
    if len(text) <= limit:
        return text
    # Keep the opening scope/summary as well as ranked details. Omitting a
    # pricing introduction, for example, can confuse a trial with a paid plan.
    boundary = text.rfind('\n', 0, 1200)
    if boundary < 0:
        boundary = min(1200, len(text))
    opening = text[:boundary]
    detail = relevant_excerpt(
        'shipping delivery returns refund exchange cancellation payment sale warranty subscription booking price trial',
        text[boundary:], limit - len(opening) - 1,
    )
    return opening + '\n' + detail


# ---- Dates --------------------------------------------------------------------

_MONTHS = ("january february march april may june july august september october november december").split()
_MONTH = r"(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)"
_DATE = re.compile(rf"\b{_MONTH}\.?\s+(\d{{1,2}})(?:st|nd|rd|th)?\b(?:,?\s+(20\d\d))?|"
                   rf"\b(\d{{1,2}})(?:st|nd|rd|th)?\s+(?:of\s+)?{_MONTH}\b\.?(?:,?\s+(20\d\d))?", re.I)
_NUMBER = {w: i for i, w in enumerate("zero one two three four five six seven eight nine ten eleven twelve".split())} | {"a": 1, "an": 1}
_AGO = re.compile(r"\b(\d{1,3}|" + "|".join(_NUMBER) + r")\s+(day|week|month)s?\s+ago\b|\b(yesterday)\b", re.I)


def _show(day):
    return f"{_MONTHS[day.month - 1].title()} {day.day}"


_DELIVERED = re.compile(r"\b(?:arriv|receiv|deliver|came|got)", re.I)


def date_facts(question, pages, today):
    """Calendar arithmetic for the dates a customer gives, so the model never does it."""
    days, delivered = [], []
    found = []
    for match in _DATE.finditer(question):
        name, number, year = (match[1], match[2], match[3]) if match[1] else (match[5], match[4], match[6])
        month = next(i for i, m in enumerate(_MONTHS, 1) if m.startswith(name.lower()[:3]))
        try:
            options = [date(int(year), month, int(number))] if year else [
                date(y, month, int(number)) for y in (today.year - 1, today.year, today.year + 1)]
        except ValueError:
            continue
        found.append((match.start(), min(options, key=lambda d: abs((d - today).days))))  # no year: the nearest one
    for match in _AGO.finditer(question):
        amount = 1 if match[3] else int(match[1]) if match[1].isdigit() else _NUMBER[match[1].lower()]
        found.append((match.start(), today - timedelta(days=amount * {"day": 1, "week": 7, "month": 30}[(match[2] or "day").lower()])))
    for start, day in found:
        days.append(day)
        clause = re.split(r"[.,;?!]|\band\b|\bbut\b", question[:start])[-1]
        if _DELIVERED.search(clause):
            delivered.append(day)
    days = sorted(set(days))[:4]
    if not days:
        return ""
    facts = [f"Today is {_show(today)}, {today.year}."]
    for i, first in enumerate(days):
        facts += [f"{_show(later)} is {(later - first).days} days after {_show(first)}." for later in days[i + 1:]]
        if first < today:
            facts.append(f"{_show(first)} was {(today - first).days} days ago.")
    # Where each published window would end, counted from delivery when the customer gave it.
    returning = re.search(r"return|refund|exchang|send\b.*\bback", question, re.I)
    topic = re.compile(r"return|refund|exchang" if returning else r"not arrived|n.t arrived|reship|lost|no update", re.I)
    windows = {int(n) for page in pages if page_kind(page) != "product" for line in page["text"].splitlines()
               if topic.search(line) for n in re.findall(r"\b(\d{1,3})[ -](?:calendar )?days?\b", line)}
    for first in sorted(set(delivered)) or [d for d in days if d < today][:1]:
        asked = [d for d in days if d > first and d not in delivered]
        for n in [n for n in sorted(windows) if 5 <= n <= 120][:6]:
            end = first + timedelta(days=n)
            facts.append(f"{n} days after {_show(first)} is {_show(end)}" + "".join(
                f", so {_show(d)} is {'within' if d <= end else 'too late for'} a {n}-day limit" for d in asked)
                + ("" if returning else f", which has {'passed' if end <= today else 'NOT been reached yet'}") + ".")
    return " ".join(facts)


_PROMISE = re.compile(r"\b(?:eligible|entitled|qualif\w+|refund|reship\w*|replacement)\b", re.I)
_CONDITION = re.compile(r"\b(?:if|once|until|unless|when|should|whether|after|may|might|could)\b", re.I)


def drop_early_promises(question, answer, pages, today):
    """Cut "you're eligible for a refund" from a reply about a late order, unless the
    customer's own dates show that every published waiting limit has passed."""
    if situation(question) != "waiting":
        return answer
    facts = date_facts(question, pages, today)
    if "which has passed" in facts and "NOT been reached" not in facts:
        return answer
    kept = [s for s in re.split(r"(?<=[.!?])\s+", answer) if not (_PROMISE.search(s) and not _CONDITION.search(s))]
    return " ".join(kept) or answer


# ---- Contradictions -------------------------------------------------------------
# A store's FAQ and its policy pages are often written years apart. Finding two
# statements that disagree is done here, reliably; the model only explains them.

_HOLIDAY = re.compile(r"holiday|christmas|festive|xmas|novem|decem", re.I)
_SPECIAL = re.compile(r"sale\b|discount|custom(?!er|s\b)|personali|wholesale|b2b|business customer|warranty|damaged|defect|faulty|process|"
                      r"wrong|incorrect|gift card|trial|in[- ]store|credited|bank", re.I)
_WINDOW = re.compile(r"\b(\d{1,3})[ -](?:calendar |business )?days?\b", re.I)
_CHARGES = (  # topic in the question and the statement, words that make a statement about something else
    ("import duties", re.compile(r"\bdut(?:y|ies)\b|customs|import (?:tax|fee|charge)", re.I), re.compile(r"\breturn", re.I)),
    ("restocking fee", re.compile(r"restocking", re.I), None),
)
_FREE = re.compile(r"\b(?:do|does|will|need) not\b|n['’]t\b|\bnope\b|\bnever\b|\bno (?:additional |extra )?(?:import|dut|customs|restocking|tax|fee|charge)", re.I)
_PAYS = re.compile(r"responsib|must (?:be paid|pay)|(?:need|have) to pay|will be charged|is charged|are charged|restocking fee (?:of|applies)", re.I)


def find_contradictions(question, pages):
    """[(topic, [(page, statement), ...])] the store makes for the same customer and that disagree."""
    lines = [(page, line.strip()) for page in pages if page_kind(page) != "product"
             for line in page["text"].splitlines() if 15 < len(line.strip()) < 700]
    found = []
    if re.search(r"\breturn|send\b.*\bback|refund", question, re.I):
        groups = {"holiday return window": {}, "normal return window": {}}
        for page, line in lines:
            for part in re.split(r"(?<=[.!?])\s+", line):
                days = _WINDOW.search(part)
                if not days or not re.search(r"\breturn", part, re.I) or _SPECIAL.search(part):
                    continue
                if not re.search(r"receiv|receipt|receival|deliver|purchase|arriv", part, re.I):
                    continue
                group = "holiday return window" if _HOLIDAY.search(line) else "normal return window"
                groups[group].setdefault(days[1], (page, line[:300]))
        holiday = groups["holiday return window"]
        topic = "holiday return window" if holiday and _HOLIDAY.search(question) else "normal return window"
        if len(groups[topic]) > 1 and len({p["id"] for p, _ in groups[topic].values()}) > 1:
            found.append((topic, list(groups[topic].values())[:3]))
    for topic, words, unrelated in _CHARGES:
        if not words.search(question):
            continue
        free, pays = [], []
        for page, line in lines:
            if not words.search(line) or _SPECIAL.search(line) and len(line) < 200:
                continue
            if unrelated and not unrelated.search(question) and unrelated.search(page["title"] + " " + line[:200]):
                continue
            if line.endswith("?"):
                continue
            sentence = next((s for s in re.split(r"(?<=[.])\s+", line) if words.search(s) and (_PAYS.search(s) or _FREE.search(s))), "")
            if _FREE.search(sentence):
                free.append((page, line[:300]))
            elif _PAYS.search(sentence):
                pays.append((page, line[:300]))
        if free and pays:
            # The plainest "you don't pay" is a short line, not a paragraph on warehouses.
            pair = [min(free, key=lambda item: len(item[1])), pays[0]]
            if pair[0][0]["id"] != pair[1][0]["id"]:
                found.append((topic, pair))
    return found


def tracking_note(pages):
    """The published sentence giving tracking the most time to appear."""
    best = (0, "")
    for page in pages:
        for sentence in re.split(r"(?<=[.!?])\s+|\n", page["text"]) if page_kind(page) != "product" else ():
            days = re.search(r"\btracking\b.*?\b(?:\d+\s*(?:-|–|to)\s*)?(\d+)\s*(?:business |working )?days?", sentence, re.I)
            if days and len(sentence) < 200 and int(days[1]) > best[0] and not re.search(r"return", sentence, re.I):
                best = (int(days[1]), sentence.strip())
    return best[1]


def contact_email(pages):
    """The address the store's own policies and help pages give most often."""
    counts = Counter(m.lower().rstrip(".") for page in pages if page_kind(page) != "product"
                     for m in re.findall(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+", page["text"]))
    return counts.most_common(1)[0][0] if counts else ""


# ---- Suggested questions -----------------------------------------------------

_DULL = re.compile(
    r"wholesale|collab|retailer|affiliate|response time|e-?mail|newsletter|privacy|get in touch|contact (?:you|us)|"
    r"safe to|who are|^what is \w+\W*$|search for|file a complaint|haven.t heard", re.I)
_GENERIC = re.compile(
    r"^(?:what(?:'s| is| are) your (?:\w+ )?(?:return|refund|shipping|exchange)?\s*(?:policy|policies)|"
    r"how long does (?:the )?(?:shipping|delivery) take|what are your shipping times|where is my order|how do i track my order)\W*$", re.I)


def _product_questions(pages):
    """Questions about options and prices of products the store really lists."""
    result = []
    for page in pages:
        if page.get("kind") != "product" or not page["url"].endswith("/collections/all"):
            continue
        for line in page["text"].splitlines():
            match = re.match(r"([^:]{3,60}): price .*?\. ([A-Za-z ]{3,20}): ([^.]+,[^.]+)\.", line)
            if not match:
                continue
            name = match[1].strip(" .")
            name = re.sub(r"\s*\([^)]*\)", "", name)  # SKU or pack size
            name = name.title() if name.isupper() else name
            option = match[2].strip().lower()
            if option in {"color", "colour", "size", "style", "material", "flavor", "flavour", "scent"} and usable_source(name):
                plural = {"color": "colors", "colour": "colours"}.get(option, option + "s")
                result.append(f"What {plural} does the {name} come in?")
    return result


def suggested_questions(pages, limit=5):
    """Questions this store's own pages answer, spread across topics.

    Nothing asserts a policy or needs an extra inference call. A site without
    evidence yields no suggestions, rather than fabricated store facts.
    """
    pages = [p for p in pages if usable_source(p["text"]) and usable_source(p["title"])]
    candidates = []  # (score, topic, question)

    def topic_of(question):
        words = set(re.findall(r"[a-z]+", question.lower()))
        return next((i for i in (4, 12, 8, 3, 11, 9, 2, 1, 0, 7, 10, 6, 5, 13, 14) if TOPICS[i] & words), -1)

    def add(score, question):
        question = re.sub(r"\s+", " ", question).strip()
        if question.isupper():
            question = re.sub(r"\b(us|uk|usa|eu|apo/fpo|i)\b", lambda m: m[0].upper(), question.capitalize())
        if 12 <= len(question) <= 130 and not _DULL.search(question) and not _GENERIC.match(question):
            candidates.append((score, topic_of(question), question))

    for page in sorted(pages, key=lambda p: page_priority(p["url"])):
        text = page["text"]
        if page.get("kind") == "help" and page["title"].endswith("?") and len(text) >= 60:
            # Yes/no questions with conditions show more than "how do I".
            conditional = bool(re.match(r"(?:Can|Do|Does|Is|Are|Will|If)\b", page["title"], re.I))
            add((24 if topic_of(page["title"]) in (4, 12, 8, 3, 9, 1) else 19) + 3 * conditional, page["title"])
        if page_kind(page) != "product":
            for match in re.finditer(r"(?:^|[\n.!?])\s*#*\s*((?:How|Can|Do|Does|What|Which|When|Where|Is|Are|Will)\b[^\n?]{8,130}\?)", text, re.I):
                question = match[1].strip()
                # A question without a following answer is just a navigation link.
                following = text[match.end():].split("\n", 2)
                if len(" ".join(following).strip()) >= 30:
                    topics = sum(bool(set(re.findall(r"[a-z]+", question.lower())) & topic) for topic in TOPICS)
                    add(12 + min(topics, 3) * 3, question[0].upper() + question[1:])
        # Condition-specific prompts from a single sentence of evidence.
        if page_kind(page) != "product":
            for passage in re.split(r"\n|(?<=[.!?])\s+", text):
                words = set(re.findall(r"[a-z]+", passage.lower()))
                if words & TOPICS[0] and words & {"sale", "sales"} and re.search(r"\d+.{0,20}(?:day|week)", passage):
                    add(30, "How does a sale affect delivery times?")
                if words & TOPICS[1] and words & {"discounted", "discount", "sale", "sales", "clearance"}:
                    add(24, "What are the return or exchange rules for sale items?")
                if words & TOPICS[1] and ("in-store" in passage.lower() or "retail outlets" in passage.lower()):
                    add(22, "Can I exchange my purchase at a store?")
                if "cash on delivery" in passage.lower():
                    add(20, "How does cash on delivery work?")
                if (words & TOPICS[3] and words & {"order", "orders", "request"} and "reserve" not in words
                        and words & {"within", "before", "hours", "hour", "shipped", "processed", "dispatched"}):
                    add(18, "What are the conditions for cancelling an order?")
                if "final sale" in passage.lower():
                    add(25, "Which items are final sale?")
                if "restocking fee" in passage.lower():
                    add(25, "Is there a restocking fee on returns?")
                if re.search(r"free\b.{0,40}\b(?:shipping|delivery)\b.{0,60}\d|(?:over|above)\b.{0,20}\d.{0,40}free (?:shipping|delivery)", passage, re.I):
                    add(21, "When do I qualify for free shipping?")
                place = re.match(r"(Canada|Australia|USA|United States|United Kingdom|UK|Germany|Norway|Switzerland|Europe)\b.{0,40}?:.{0,20}\d", passage)
                if place:
                    name = {"USA": "the USA", "UK": "the UK", "United States": "the United States", "United Kingdom": "the UK"}.get(place[1], place[1])
                    add(23, f"How long does delivery to {name} take?")
        if page_priority(page["url"]) == 2 and "pricing" in page["url"]:
            if re.search(r"\btrial\b", text, re.I):
                add(20, "How does the free trial work?" if re.search(r"free trial|trial.{0,30}free", text, re.I) else "How does the trial work?")
            if re.search(r"\b(?:price|pricing|package|plan)\b", text, re.I):
                add(19, "What plans are available and what do they include?")
    for question in _product_questions(pages)[:1]:
        add(25, question)

    result, seen, topics_used = [], set(), set()
    ordered = sorted(candidates, key=lambda item: -item[0])
    # First one per topic, then fill up: five questions about returns teach nothing.
    for one_per_topic in (True, False):
        for _, topic, question in ordered:
            words = frozenset(_stem(w) for w in _tokens(question)) - {_stem(w) for w in STOP_WORDS}
            if len(result) >= limit or (one_per_topic and topic in topics_used and topic != -1):
                continue
            if any(len(words & other) >= 0.6 * min(len(words), len(other) or 1) for other in seen):
                continue
            seen.add(words)
            topics_used.add(topic)
            result.append(question)
    return result
