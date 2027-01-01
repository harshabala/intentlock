// heuristic-policy.js — IntentLock heuristic & site policy engine
// Storage schema: chrome.storage.local key `heuristicPolicy`, version 1

export const DRIFT_CONFIDENCE_THRESHOLD = 0.7;
export const DWELL_DISTRACTION_MS = 60_000;
export const DWELL_UNALIGNED_MS = 120_000;

// ── Intent taxonomy ────────────────────────────────────────────────────

export const INTENT_CATEGORIES = [
  {
    id: 'job_search',
    label: 'Job Search',
    description: 'Applying for jobs, reviewing offers, interview prep',
    keywords: ['job', 'jobs', 'resume', 'cv', 'apply', 'application', 'interview', 'career',
      'hiring', 'salary', 'recruiter', 'linkedin', 'glassdoor', 'offer', 'employment',
      'position', 'role', 'cover', 'letter', 'portfolio', 'openings'],
    defaultStrictness: 'balanced',
  },
  {
    id: 'deep_work',
    label: 'Deep Work',
    description: 'Focused uninterrupted work on a specific deliverable',
    keywords: ['deep', 'focus', 'concentrate', 'report', 'proposal', 'deliverable', 'deadline',
      'quarterly', 'annual', 'analysis', 'presentation', 'deck', 'spreadsheet', 'document',
      'review', 'audit', 'plan', 'strategy'],
    defaultStrictness: 'strict',
  },
  {
    id: 'coding',
    label: 'Coding',
    description: 'Writing, debugging, or reviewing code',
    keywords: ['code', 'coding', 'programming', 'debug', 'feature', 'bug', 'fix', 'refactor',
      'deploy', 'build', 'test', 'api', 'function', 'component', 'module', 'react', 'python',
      'javascript', 'typescript', 'extension', 'backend', 'frontend', 'script', 'class',
      'database', 'query', 'endpoint', 'pull', 'request', 'merge', 'commit',
      'heap', 'devtools', 'stack', 'error', 'exception', 'trace', 'profile', 'async', 'git'],
    defaultStrictness: 'strict',
  },
  {
    id: 'learning',
    label: 'Learning',
    description: 'Studying a topic, taking a course, reading technical material',
    keywords: ['learn', 'study', 'course', 'tutorial', 'understand', 'lecture', 'lesson',
      'chapter', 'book', 'documentation', 'algorithm', 'concept', 'machine', 'data', 'science',
      'math', 'physics', 'history', 'language', 'certificate', 'exam', 'practice',
      'formula', 'equation', 'theorem', 'problem', 'solution', 'notes', 'exercises'],
    defaultStrictness: 'balanced',
  },
  {
    id: 'writing',
    label: 'Writing',
    description: 'Writing a document, article, essay, or creative piece',
    keywords: ['write', 'draft', 'drafting', 'article', 'blog', 'essay', 'post', 'content',
      'copy', 'script', 'story', 'novel', 'chapter', 'edit', 'revise', 'proofread', 'outline',
      'thesis', 'email', 'newsletter', 'caption'],
    defaultStrictness: 'strict',
  },
  {
    id: 'research',
    label: 'Research',
    description: 'Gathering information on a specific topic',
    keywords: ['research', 'investigate', 'find', 'information', 'facts', 'sources', 'references',
      'compare', 'survey', 'literature', 'background', 'context', 'data', 'statistics',
      'market', 'competitors', 'pricing'],
    defaultStrictness: 'balanced',
  },
  {
    id: 'admin',
    label: 'Admin & Ops',
    description: 'Email, scheduling, invoicing, and operational tasks',
    keywords: ['email', 'calendar', 'schedule', 'invoice', 'billing', 'expense', 'meeting',
      'agenda', 'slack', 'admin', 'operational', 'payroll', 'contract', 'sign', 'approval',
      'onboard', 'offboard', 'ticket', 'helpdesk', 'tax', 'taxes', 'inbox', 'receipt', 'vendor', 'accounting', 'claim', 'claims'],
    defaultStrictness: 'relaxed',
  },
  {
    id: 'creative',
    label: 'Creative Work',
    description: 'Design, illustration, video editing, or other creative output',
    keywords: ['design', 'illustration', 'graphic', 'creative', 'art', 'video', 'edit', 'photo',
      'brand', 'logo', 'ui', 'ux', 'figma', 'sketch', 'canva', 'animation', 'render',
      'color', 'typography', 'layout', 'wireframe', 'prototype'],
    defaultStrictness: 'balanced',
  },
  {
    id: 'health',
    label: 'Health & Wellness',
    description: 'Medical research, fitness, nutrition, or mental health tasks',
    keywords: ['health', 'fitness', 'workout', 'diet', 'nutrition', 'medical', 'doctor',
      'symptom', 'exercise', 'wellness', 'mental', 'therapy', 'medication', 'appointment',
      'insurance', 'prescription', 'condition', 'hsa', 'fsa', 'benefit', 'dental', 'vision'],
    defaultStrictness: 'relaxed',
  },
  {
    id: 'shopping',
    label: 'Shopping',
    description: 'Purchasing specific items or comparing products',
    keywords: ['buy', 'purchase', 'shop', 'order', 'product', 'price', 'compare', 'amazon',
      'ebay', 'gift', 'checkout', 'cart', 'shipping', 'deal', 'discount', 'coupon'],
    defaultStrictness: 'relaxed',
  },
  {
    id: 'communication',
    label: 'Communication',
    description: 'Messaging, email catch-up, or coordinating with others',
    keywords: ['message', 'chat', 'email', 'inbox', 'communicate', 'reply', 'respond', 'send',
      'coordinate', 'team', 'colleague', 'client', 'follow', 'meeting', 'standup',
      'update', 'sync', 'discuss'],
    defaultStrictness: 'relaxed',
  },
  {
    id: 'entertainment_allowed',
    label: 'Entertainment (Allowed)',
    description: 'Intentional relaxation — browsing is the goal',
    keywords: ['watch', 'relax', 'fun', 'entertain', 'movie', 'show', 'game', 'gaming',
      'browse', 'scroll', 'chill', 'leisure', 'break', 'hobby', 'youtube', 'netflix',
      'series', 'stream', 'anime'],
    defaultStrictness: 'relaxed',
  },
];

const STOP_WORDS = new Set([
  'about', 'after', 'again', 'also', 'from', 'have', 'into', 'latest',
  'make', 'need', 'page', 'some', 'task', 'that', 'this', 'with', 'your',
  'going', 'want', 'just', 'doing', 'today', 'been', 'will', 'should',
  'could', 'would', 'when', 'what', 'which', 'where', 'very',
  'the', 'and', 'for', 'are', 'who', 'how', 'was', 'were', 'not', 'out',
  'our', 'new', 'top', 'get', 'all', 'any', 'use', 'two', 'day', 'see',
  'way', 'try', 'let', 'per', 'off', 'may', 'but', 'did', 'can', 'why',
  'yes', 'yet', 'her', 'him', 'his', 'its', 'too', 'set', 'run', 'act',
  'add', 'ask', 'say', 'one', 'has', 'had',
]);

function tokenize(text) {
  return String(text || '').toLowerCase().match(/[a-z0-9]+/g) || [];
}

export function classifyIntentCategory(intentText) {
  const tokens = tokenize(intentText).filter(w => w.length > 2 && !STOP_WORDS.has(w));
  if (tokens.length === 0) {
    return { categoryId: null, confidence: 0, matchedKeywords: [] };
  }

  let bestCategory = null;
  let bestScore = 0;
  let bestMatched = [];

  for (const cat of INTENT_CATEGORIES) {
    const keywordSet = new Set(cat.keywords);
    const matched = tokens.filter(t =>
      keywordSet.has(t) || cat.keywords.some(k => t.length > 4 && (k.startsWith(t) || t.startsWith(k)))
    );
    const score = matched.length / Math.max(tokens.length, 1);
    if (score > bestScore) {
      bestScore = score;
      bestCategory = cat.id;
      bestMatched = matched;
    }
  }

  return {
    categoryId: bestCategory,
    confidence: Math.min(bestScore, 1),
    matchedKeywords: [...new Set(bestMatched)],
  };
}

// ── Site taxonomy ──────────────────────────────────────────────────────

export const SITE_CATEGORIES = [
  {
    id: 'social_media',
    label: 'Social Media',
    description: 'General social networking and sharing platforms',
    defaultPolicy: 'block',
    domains: [
      'facebook.com', 'instagram.com', 'twitter.com', 'x.com', 'threads.net',
      'snapchat.com', 'pinterest.com', 'tumblr.com', 'mastodon.social', 'mastodon.online',
      'bsky.app', 'myspace.com', 'vk.com', 'weibo.com', 'wechat.com', 'renren.com',
      'mewe.com', 'parler.com', 'gab.com', 'clubhouse.com', 'mix.com',
      'band.us', 'nextdoor.com', 'taringa.net', 'diaspora.social',
    ],
  },
  {
    id: 'short_video',
    label: 'Short Video & YouTube',
    description: 'Video platforms optimized for passive entertainment consumption',
    defaultPolicy: 'block',
    domains: [
      'youtube.com', 'tiktok.com', 'douyin.com', 'kwai.com', 'triller.co',
      'likee.video', 'cheez.tv', 'snackvideo.com', 'moj.in', 'roposo.com',
    ],
    pathPatterns: ['youtube\\.com/watch', 'youtube\\.com/shorts', 'youtube\\.com/feed'],
  },
  {
    id: 'streaming',
    label: 'Video Streaming',
    description: 'Movie and TV show streaming services',
    defaultPolicy: 'block',
    domains: [
      'netflix.com', 'hulu.com', 'disneyplus.com', 'hbomax.com', 'max.com',
      'primevideo.com', 'tv.apple.com', 'peacocktv.com', 'paramountplus.com',
      'fubo.tv', 'sling.com', 'philo.com', 'crunchyroll.com', 'funimation.com',
      'mubi.com', 'britbox.com', 'acornnetwork.com', 'shudder.com',
      'discoveryplus.com', 'espnplus.com', 'plex.tv', 'tubitv.com',
      'pluto.tv', 'vudu.com', 'crackle.com', 'kanopy.com', 'mxplayer.in',
      'hotstar.com', 'sonyliv.com', 'zee5.com', 'voot.com', 'jiocinema.com',
      'dailymotion.com', 'aha.video', 'sunnxt.com', 'erosnow.com',
      'altbalaji.com', 'stan.com.au', 'nowtv.com', 'itv.com', 'viki.com',
      'bilibili.com', 'iq.com',
    ],
  },
  {
    id: 'gaming',
    label: 'Gaming',
    description: 'Online games, gaming platforms, and game stores',
    defaultPolicy: 'warn',
    domains: [
      'twitch.tv', 'store.steampowered.com', 'epicgames.com', 'gog.com',
      'origin.com', 'ubisoft.com', 'blizzard.com', 'xbox.com', 'playstation.com',
      'nintendo.com', 'itch.io', 'miniclip.com', 'kongregate.com',
      'armor-games.com', 'coolmathgames.com', 'poki.com', 'y8.com',
      'friv.com', 'addictinggames.com', 'roblox.com', 'minecraft.net',
      'fortnite.com', 'leagueoflegends.com', 'dota2.com', 'pathofexile.com',
      'guildwars2.com', 'wowhead.com', 'curse.com', 'overwolf.com',
      'gamesradar.com', 'ign.com', 'gamespot.com', 'polygon.com',
      'chess.com', 'lichess.org', 'store.epicgames.com', 'steamcommunity.com',
      'kotaku.com', 'pcgamer.com', 'crazygames.com',
    ],
  },
  {
    id: 'news',
    label: 'News',
    description: 'General news, politics, and current events',
    defaultPolicy: 'warn',
    domains: [
      'cnn.com', 'foxnews.com', 'bbc.com', 'bbc.co.uk', 'nytimes.com',
      'theguardian.com', 'washingtonpost.com', 'wsj.com', 'reuters.com',
      'apnews.com', 'nbcnews.com', 'cbsnews.com', 'msnbc.com',
      'huffpost.com', 'politico.com', 'thehill.com', 'npr.org',
      'aljazeera.com', 'dw.com', 'euronews.com', 'axios.com',
      'vox.com', 'theatlantic.com', 'newyorker.com', 'slate.com',
      'salon.com', 'dailybeast.com', 'breitbart.com', 'newsweek.com',
      'time.com', 'techcrunch.com', 'theverge.com', 'wired.com',
      'arstechnica.com', 'engadget.com', 'zdnet.com', 'cnet.com',
      'gizmodo.com', 'lifehacker.com', 'mashable.com', 'buzzfeed.com',
      'vice.com', 'businessinsider.com', 'fortune.com', 'fastcompany.com',
      'inc.com', 'entrepreneur.com', 'cnbc.com', 'marketwatch.com',
      'usatoday.com', 'latimes.com', 'nypost.com', 'dailymail.co.uk',
      'independent.co.uk', 'telegraph.co.uk', 'thesun.co.uk',
      'ndtv.com', 'timesofindia.com', 'indiatimes.com', 'hindustantimes.com',
      'indianexpress.com', 'thehindu.com', 'indiatoday.in', 'news18.com',
      'livemint.com', 'moneycontrol.com', 'business-standard.com',
      'firstpost.com', 'scroll.in', 'thewire.in', 'theprint.in',
      'thequint.com', 'deccanherald.com', 'zeenews.india.com', 'abplive.com',
      'aajtak.in', 'bhaskar.com', 'news.google.com', 'msn.com', 'yahoo.com',
      'news.yahoo.com', 'foxbusiness.com', 'ft.com', 'economist.com',
      'sky.com', 'mirror.co.uk', 'metro.co.uk', 'smh.com.au', 'abc.net.au',
      'cbc.ca', 'globalnews.ca', 'straitstimes.com', 'scmp.com', 'lemonde.fr',
      'spiegel.de', 'elpais.com', 'tmz.com', 'people.com', 'eonline.com',
      'variety.com', 'hollywoodreporter.com', 'deadline.com', 'pinkvilla.com',
      'filmfare.com', 'bollywoodhungama.com', 'koimoi.com', 'behindwoods.com',
      'rottentomatoes.com', 'imdb.com', 'macrumors.com', '9to5mac.com',
      '9to5google.com', 'androidauthority.com', 'androidpolice.com',
      'gsmarena.com', 'tomsguide.com', 'techradar.com', 'xda-developers.com',
      'boredpanda.com', 'upworthy.com',
    ],
  },
  {
    id: 'forums',
    label: 'Forums & Discussion',
    description: 'Community discussion boards and Q&A sites',
    defaultPolicy: 'warn',
    domains: [
      'reddit.com', 'news.ycombinator.com', 'quora.com', 'stackexchange.com',
      'stackoverflow.com', 'superuser.com', 'serverfault.com', 'askubuntu.com',
      'unix.stackexchange.com', 'math.stackexchange.com', 'physics.stackexchange.com',
      '4chan.org', 'community.atlassian.com', 'discuss.python.org',
      'forum.unity.com', 'forums.developer.apple.com', 'discourse.org',
      'lemmy.world', 'kbin.social', 'tildes.net',
    ],
  },
  {
    id: 'shopping',
    label: 'Shopping',
    description: 'E-commerce and retail sites',
    defaultPolicy: 'warn',
    domains: [
      'amazon.com', 'ebay.com', 'etsy.com', 'walmart.com', 'target.com',
      'bestbuy.com', 'newegg.com', 'costco.com', 'bhphotovideo.com',
      'adorama.com', 'aliexpress.com', 'wish.com', 'temu.com',
      'shein.com', 'asos.com', 'zara.com', 'hm.com', 'uniqlo.com',
      'nordstrom.com', 'macys.com', 'kohls.com', 'gap.com',
      'wayfair.com', 'overstock.com', 'homedepot.com', 'lowes.com',
      'ikea.com', 'chewy.com', 'petco.com', 'petsmart.com',
      'rei.com', 'patagonia.com', 'nike.com', 'adidas.com', 'underarmour.com',
      'zappos.com', 'sephora.com', 'ulta.com', 'walgreens.com', 'cvs.com',
      'rakuten.com', 'groupon.com', 'woot.com', 'slickdeals.net',
      'flipkart.com', 'myntra.com', 'ajio.com', 'nykaa.com', 'meesho.com',
      'snapdeal.com', 'tatacliq.com', 'croma.com', 'reliancedigital.in',
      'bigbasket.com', 'blinkit.com', 'zepto.com', 'swiggy.com', 'zomato.com',
      'bookmyshow.com', 'olx.in', 'carwale.com', 'cardekho.com',
      'firstcry.com', 'lenskart.com', 'pepperfry.com', 'doordash.com',
      'ubereats.com', 'deliveroo.co.uk', 'justeat.com', 'grubhub.com',
      'zalando.com', 'argos.co.uk', 'johnlewis.com',
    ],
  },
  {
    id: 'email',
    label: 'Email',
    description: 'Web-based email clients',
    defaultPolicy: 'allow',
    domains: [
      'mail.google.com', 'gmail.com', 'outlook.com', 'outlook.live.com',
      'mail.yahoo.com', 'protonmail.com', 'mail.proton.me', 'tutanota.com',
      'fastmail.com', 'zoho.com', 'icloud.com', 'aol.com', 'gmx.com',
      'yandex.com', 'mail.ru',
    ],
  },
  {
    id: 'messaging',
    label: 'Messaging & Chat',
    description: 'Instant messaging and team communication tools',
    defaultPolicy: 'allow',
    domains: [
      'slack.com', 'discord.com', 'web.whatsapp.com', 'web.telegram.org',
      'signal.org', 'messenger.com', 'teams.microsoft.com',
      'meet.google.com', 'zoom.us', 'whereby.com', 'gather.town',
      'lark.com', 'mattermost.com', 'rocketchat.com', 'wire.com',
      'keybase.io', 'element.io', 'matrix.org',
    ],
  },
  {
    id: 'job_boards',
    label: 'Job Boards',
    description: 'Job listings and application platforms',
    defaultPolicy: 'allow',
    domains: [
      'indeed.com', 'glassdoor.com', 'monster.com', 'ziprecruiter.com',
      'careerbuilder.com', 'simplyhired.com', 'dice.com', 'greenhouse.io',
      'lever.co', 'workday.com', 'icims.com', 'taleo.net', 'jobvite.com',
      'hired.com', 'wellfound.com', 'otta.com', 'remoteok.com',
      'weworkremotely.com', 'remotive.io', 'flexjobs.com', 'angel.co',
      'builtin.com', 'techcareers.com', 'cyberseek.org',
    ],
  },
  {
    id: 'professional_network',
    label: 'Professional Network',
    description: 'LinkedIn and professional community platforms',
    defaultPolicy: 'allow',
    domains: [
      'linkedin.com', 'xing.com', 'meetup.com', 'lunchclub.com',
      'clarity.fm', 'toptal.com', 'upwork.com', 'fiverr.com',
      'freelancer.com', 'guru.com', '99designs.com', 'contra.com',
      'workco.com', 'bench.co',
    ],
  },
  {
    id: 'documentation',
    label: 'Documentation & Reference',
    description: 'Technical documentation, API references, and language specs',
    defaultPolicy: 'allow',
    domains: [
      'developer.mozilla.org', 'devdocs.io', 'docs.python.org',
      'docs.microsoft.com', 'learn.microsoft.com', 'docs.aws.amazon.com',
      'cloud.google.com', 'developer.apple.com', 'developer.android.com',
      'docs.docker.com', 'kubernetes.io', 'reactjs.org', 'react.dev', 'vuejs.org',
      'angular.io', 'nextjs.org', 'svelte.dev', 'deno.land',
      'nodejs.org', 'npmjs.com', 'pypi.org', 'crates.io', 'pkg.go.dev',
      'rubygems.org', 'packagist.org', 'hex.pm', 'docs.rs',
      'cppreference.com', 'en.cppreference.com', 'php.net',
      'ruby-doc.org', 'javadoc.io', 'docs.spring.io',
      'postgresql.org', 'jestjs.io', 'gobyexample.com', 'owasp.org',
      'git-scm.com', 'typescriptlang.org', 'archlinux.org', 'w3schools.com',
      'geeksforgeeks.org', 'baeldung.com', 'tutorialspoint.com', 'mdn.dev',
      'web.dev', 'vitest.dev', 'vitejs.dev', 'playwright.dev', 'eslint.org',
      'prettier.io', 'tailwindcss.com', 'bun.sh', 'prisma.io', 'rust-lang.org', 'golang.org',
    ],
  },
  {
    id: 'code_forge',
    label: 'Code & Version Control',
    description: 'Source code hosting, CI/CD, and collaborative development',
    defaultPolicy: 'allow',
    domains: [
      'github.com', 'gitlab.com', 'bitbucket.org', 'codeberg.org',
      'sourceforge.net', 'gitee.com', 'launchpad.net', 'sr.ht',
      'replit.com', 'glitch.com', 'codepen.io', 'jsfiddle.net',
      'codesandbox.io', 'stackblitz.com', 'gitpod.io',
      'circleci.com', 'travis-ci.org', 'jenkins.io', 'drone.io',
    ],
  },
  {
    id: 'ai_tools',
    label: 'AI Tools',
    description: 'AI assistants, code generation, and LLM platforms',
    defaultPolicy: 'allow',
    domains: [
      'chat.openai.com', 'claude.ai', 'gemini.google.com', 'bard.google.com',
      'perplexity.ai', 'you.com', 'phind.com', 'poe.com',
      'character.ai', 'replika.com', 'midjourney.com', 'stability.ai',
      'playground.ai', 'runwayml.com', 'elevenlabs.io',
      'huggingface.co', 'replicate.com', 'together.ai', 'cohere.com',
      'anthropic.com', 'openai.com', 'mistral.ai', 'groq.com',
    ],
  },
  {
    id: 'finance',
    label: 'Finance & Markets',
    description: 'Stock markets, banking, trading, and crypto',
    defaultPolicy: 'warn',
    domains: [
      'bloomberg.com', 'finance.yahoo.com', 'cnbc.com',
      'investing.com', 'seekingalpha.com', 'morningstar.com',
      'robinhood.com', 'etrade.com', 'schwab.com', 'fidelity.com',
      'vanguard.com', 'tdameritrade.com', 'webull.com', 'm1finance.com',
      'binance.com', 'coinbase.com', 'kraken.com', 'crypto.com',
      'coinmarketcap.com', 'coingecko.com', 'tradingview.com',
      'bankrate.com', 'nerdwallet.com', 'mint.com', 'creditkarma.com',
      'experian.com', 'equifax.com', 'transunion.com',
      'ally.com', 'sofi.com', 'chime.com', 'capitalone.com',
    ],
  },
  {
    id: 'sports',
    label: 'Sports',
    description: 'Sports news, scores, fantasy sports, and analysis',
    defaultPolicy: 'warn',
    domains: [
      'espn.com', 'nfl.com', 'nba.com', 'mlb.com', 'nhl.com',
      'mls.com', 'fifa.com', 'uefa.com', 'si.com', 'bleacherreport.com',
      'cbssports.com', 'nbcsports.com', 'foxsports.com', 'theathletic.com',
      'sofascore.com', 'flashscore.com', 'soccerway.com',
      'draftkings.com', 'fanduel.com', 'yahoo.com/sports',
      'cricbuzz.com', 'espncricinfo.com', 'iplt20.com', 'icc-cricket.com',
      'bcci.tv', 'goal.com', 'skysports.com', 'formula1.com', 'nba2k.com',
      'transfermarkt.com', 'livescore.com', 'onefootball.com', 'wwe.com',
      'ufc.com', 'chess24.com', 'sportskeeda.com', 'dream11.com',
      'olympics.com',
    ],
  },
  {
    id: 'gambling',
    label: 'Gambling',
    description: 'Online casinos, sports betting, and poker sites',
    defaultPolicy: 'block',
    domains: [
      'betway.com', 'bet365.com', 'ladbrokes.com', 'williamhill.com',
      'pokerstars.com', '888casino.com', 'bwin.com', 'unibet.com',
      'paddypower.com', 'bodog.com', 'bovada.lv', 'mybookie.ag',
      'betmgm.com', 'caesarssportsbook.com', 'pointsbet.com',
      'barstoolsportsbook.com', 'wynnbet.com',
    ],
  },
  {
    id: 'memes',
    label: 'Memes & Humor',
    description: 'Meme aggregators and humor content sites',
    defaultPolicy: 'block',
    domains: [
      '9gag.com', 'ifunny.co', 'imgur.com', 'memedroid.com',
      'cheezburger.com', 'knowyourmeme.com', 'funnyjunk.com',
      'lolcat.com', 'ebaumsworld.com',
      'thechive.com', 'memebase.cheezburger.com',
    ],
  },
  {
    id: 'productivity',
    label: 'Productivity Tools',
    description: 'Task management, notes, documents, and work tools',
    defaultPolicy: 'allow',
    domains: [
      'notion.so', 'trello.com', 'asana.com', 'monday.com', 'clickup.com',
      'todoist.com', 'ticktick.com', 'evernote.com', 'onenote.com',
      'obsidian.md', 'roamresearch.com', 'logseq.com', 'coda.io',
      'airtable.com', 'docs.google.com', 'sheets.google.com',
      'slides.google.com', 'drive.google.com', 'dropbox.com',
      'box.com', 'onedrive.live.com', 'calendar.google.com',
      'calendly.com', 'loom.com', 'descript.com', 'grammarly.com',
      'hemingwayapp.com', 'zotero.org', 'mendeley.com',
      'miro.com', 'figjam.com', 'figma.com', 'canva.com',
      'lucidchart.com', 'whimsical.com', 'linear.app',
      'jira.atlassian.com', 'confluence.atlassian.com',
      'basecamp.com', 'wrike.com', 'teamwork.com', 'smartsheet.com',
      'craft.do', 'bear.app', 'ulysses.app', 'ia.net',
      'admin.google.com', 'quickbooks.com', 'intuit.com', 'intercom.com', 'zeroheight.com', 'sentry.io',
    ],
  },
  {
    id: 'health',
    label: 'Health & Medical',
    description: 'Health information, medical resources, and wellness apps',
    defaultPolicy: 'allow',
    domains: [
      'webmd.com', 'mayoclinic.org', 'healthline.com', 'medlineplus.gov',
      'nih.gov', 'cdc.gov', 'who.int', 'nhs.uk', 'drugs.com',
      'rxlist.com', 'medscape.com', 'pubmed.ncbi.nlm.nih.gov',
      'myfitnesspal.com', 'loseit.com', 'cronometer.com',
      'calm.com', 'headspace.com', 'betterhelp.com', 'talkspace.com',
      'zocdoc.com', 'goodrx.com', 'cvs.com/minuteclinic',
    ],
  },
  {
    id: 'travel',
    label: 'Travel & Booking',
    description: 'Flight and hotel booking, travel planning and research',
    defaultPolicy: 'allow',
    domains: [
      'booking.com', 'airbnb.com', 'hotels.com', 'expedia.com',
      'kayak.com', 'priceline.com', 'orbitz.com', 'tripadvisor.com',
      'skyscanner.com', 'momondo.com', 'google.com/travel',
      'united.com', 'delta.com', 'aa.com', 'southwest.com',
      'vrbo.com', 'hipcamp.com', 'hostelworld.com', 'agoda.com',
    ],
  },
];

export const DOMAIN_TO_CATEGORY = new Map();
for (const cat of SITE_CATEGORIES) {
  for (const domain of cat.domains) {
    const normalized = String(domain).replace(/^www\./, '').toLowerCase();
    if (normalized && !DOMAIN_TO_CATEGORY.has(normalized)) {
      DOMAIN_TO_CATEGORY.set(normalized, cat.id);
    }
  }
}

// Mobile hosts follow their base site (m.youtube.com is youtube.com). Other
// subdomains are not inherited: docs.aws.amazon.com is not shopping.
const MOBILE_HOST_PREFIX = /^(?:m|mobile)\./;

// Brands that run the same site under country domains: amazon.in and amazon.co.uk are amazon.com.
const COUNTRY_SITE = /(^|\.)(amazon|ebay|ikea|google|yahoo|bing|indeed|glassdoor|booking|airbnb|tripadvisor|skyscanner|pinterest)\.(?:com?\.)?[a-z]{2}$/;

export function canonicalHost(hostname) {
  return String(hostname || '').replace(/^www\./, '').toLowerCase().replace(COUNTRY_SITE, '$1$2.com');
}

export function getSiteCategory(hostname) {
  if (!hostname) return null;
  const normalized = canonicalHost(hostname);
  const categoryId = DOMAIN_TO_CATEGORY.get(normalized)
    || DOMAIN_TO_CATEGORY.get(normalized.replace(MOBILE_HOST_PREFIX, ''));
  if (!categoryId) return null;
  const cat = SITE_CATEGORIES.find(c => c.id === categoryId);
  return cat ? { categoryId, label: cat.label } : null;
}

// ── Policy schema + builders ──────────────────────────────────────────

export const STRICTNESS_PRESETS = {
  strict: {
    social_media:        'block',
    short_video:         'block',
    streaming:           'block',
    gaming:              'block',
    forums:              'block',
    memes:               'block',
    gambling:            'block',
    news:                'warn',
    shopping:            'warn',
    sports:              'warn',
    finance:             'warn',
    email:               'allow',
    messaging:           'allow',
    job_boards:          'allow',
    professional_network:'allow',
    documentation:       'allow',
    code_forge:          'allow',
    ai_tools:            'allow',
    productivity:        'allow',
    health:              'allow',
    travel:              'allow',
  },
  balanced: {
    social_media:        'block',
    short_video:         'block',
    streaming:           'block',
    gaming:              'warn',
    forums:              'warn',
    memes:               'block',
    gambling:            'block',
    news:                'warn',
    shopping:            'warn',
    sports:              'warn',
    finance:             'allow',
    email:               'allow',
    messaging:           'allow',
    job_boards:          'allow',
    professional_network:'allow',
    documentation:       'allow',
    code_forge:          'allow',
    ai_tools:            'allow',
    productivity:        'allow',
    health:              'allow',
    travel:              'allow',
  },
  relaxed: {
    social_media:        'warn',
    short_video:         'block',
    streaming:           'warn',
    gaming:              'warn',
    forums:              'allow',
    memes:               'warn',
    gambling:            'warn',
    news:                'allow',
    shopping:            'allow',
    sports:              'allow',
    finance:             'allow',
    email:               'allow',
    messaging:           'allow',
    job_boards:          'allow',
    professional_network:'allow',
    documentation:       'allow',
    code_forge:          'allow',
    ai_tools:            'allow',
    productivity:        'allow',
    health:              'allow',
    travel:              'allow',
  },
};

export function buildDefaultPolicy(intentCategoryId, strictness) {
  const intentCat = INTENT_CATEGORIES.find(c => c.id === intentCategoryId);
  const resolvedStrictness = strictness || intentCat?.defaultStrictness || 'balanced';
  const preset = STRICTNESS_PRESETS[resolvedStrictness] || STRICTNESS_PRESETS.balanced;
  return {
    version: 1,
    intentCategoryId: intentCategoryId || null,
    strictness: resolvedStrictness,
    categoryPolicies: { ...preset },
    customBlockDomains: [],
    customAllowDomains: [],
    setupCompleted: false,
  };
}

/**
 * The policy for one session: a clear intent sets the category, an unclear one uses the stored work mode.
 * `intentCategoryAssumed` marks the second case, so sites that suit the mode count as aligned while the
 * drift rules still only ask, and never lock, for an intent they cannot read.
 */
export function mergePolicyWithIntent(intentText, existingPolicy = null) {
  const { categoryId } = classifyIntentCategory(intentText);
  const base = existingPolicy ? { ...existingPolicy } : buildDefaultPolicy(categoryId, null);
  const stored = INTENT_CATEGORIES.some(category => category.id === base.intentCategoryId) ? base.intentCategoryId : null;
  base.intentCategoryId = categoryId || stored;
  delete base.intentCategoryAssumed;
  if (!categoryId && stored) base.intentCategoryAssumed = true;
  return base;
}

function normalizeHostname(h) {
  return String(h || '').replace(/^www\./, '').toLowerCase();
}

// Custom rules cover a domain and its subdomains at label boundaries
// (reddit.com covers old.reddit.com, never reddit.com.evil.test). The most
// specific rule wins; an allow wins a tie with a block of the same scope.
export function customRuleDecision(hostname, policy) {
  const host = normalizeHostname(hostname);
  if (!host) return null;
  let best = null;
  const consider = (list, decision) => {
    for (const raw of Array.isArray(list) ? list : []) {
      const domain = normalizeHostname(raw);
      if (!domain || (host !== domain && !host.endsWith(`.${domain}`))) continue;
      if (!best || domain.length > best.length || (domain.length === best.length && decision === 'allow')) {
        best = { length: domain.length, decision };
      }
    }
  };
  consider(policy?.customBlockDomains, 'block');
  consider(policy?.customAllowDomains, 'allow');
  return best?.decision || null;
}

export function resolveDomainPolicy(hostname, policy) {
  try {
    if (!policy || typeof policy !== 'object') return 'neutral';
    const normalized = normalizeHostname(hostname);
    if (!normalized) return 'neutral';

    const custom = customRuleDecision(normalized, policy);
    if (custom) return custom;

    const lookup = getSiteCategory(normalized);
    if (!lookup) return 'neutral';
    return policy.categoryPolicies?.[lookup.categoryId] || 'neutral';
  } catch {
    return 'neutral';
  }
}

// ── Drift evaluator ────────────────────────────────────────────────────

function parseUrl(url) {
  try {
    const parsed = new URL(url);
    return {
      hostname: parsed.hostname.replace(/^www\./, '').toLowerCase(),
      text: `${parsed.hostname} ${parsed.pathname} ${parsed.search}`.toLowerCase(),
    };
  } catch {
    return null;
  }
}

export function intentTerms(intent) {
  return [...new Set(
    tokenize(intent).filter(w => w.length >= 3 && !STOP_WORDS.has(w))
  )];
}

// Words that turn up in tasks and on any page: "review the plan" and "customer reviews" share
// nothing. They are evidence only when the task has no better words, and then one is not enough.
const EVERYDAY_WORDS = new Set((
  'write writing read reading review reviews plan planning prepare finish complete start work working build building '
  + 'create draft edit update check find look learn study research compare test tests testing fix open send reply respond '
  + 'buy choose pick decide manage organise organize watch show list note notes report reports product products feature features service services project projects '
  + 'article articles post posts book online home live video videos page pages site web app apps '
  + 'mobile data info information content team company user users people person friend friends '
  + 'best good great better latest first last next year month week weekly monthly quarterly annual daily time today tomorrow '
  + 'january february march april june july august september october november december '
  + 'monday tuesday wednesday thursday friday saturday sunday morning evening night '
  + 'order price deal offer free small simple quick full long short main part section chapter episode version number '
  + 'idea ideas thing things stuff help guide tips question questions answer problem issue issues change changes '
  + 'set setup make take give keep call meeting board file files document text message messages'
).split(/\s+/));

/** The words that carry the topic of an intent, and how many of them a page has to show. */
export function topicTerms(intent) {
  const terms = intentTerms(intent);
  const specific = terms.filter(term => !EVERYDAY_WORDS.has(term));
  return specific.length ? { terms: specific, needed: 1 } : { terms, needed: Math.min(2, terms.length) };
}

export function stem(w) {
  for (const suffix of ['ations', 'ation', 'ings', 'ing', 'ions', 'ion', 'ed', 'es', 's']) {
    if (w.length - suffix.length >= 4 && w.endsWith(suffix)) return w.slice(0, -suffix.length);
  }
  return w;
}

/** Whether a word is an intent term, allowing for endings: "art" is not in "start". */
export function termMatches(token, term) {
  const a = stem(token);
  const b = stem(term);
  if (a === b) return true;
  return Math.min(a.length, b.length) >= 5 && (a.startsWith(b) || b.startsWith(a));
}

/** Whether an address mentions a term. Long terms may be run together, as in /r/dataengineering. */
export function addressHasTerm(address, term) {
  const text = String(address).toLowerCase();
  return tokenize(text).some(token => termMatches(token, term)) || (term.length >= 5 && text.includes(term));
}

function originOf(url) {
  try {
    const parsed = new URL(url);
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.origin : null;
  } catch {
    return null;
  }
}

/** Whether a full URL (host, path, query) mentions an intent term. */
export function urlMatchesIntent(url, intent) {
  return isKeywordAligned(url, topicTerms(intent));
}

/**
 * Stored session events keep only origins. The keyword verdict that needed the
 * full path is computed once, before the path is dropped, as `intentMatch`.
 */
export function minimizeSessionEvent(event, intent) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) return null;
  const copy = { ...event };
  delete copy.pageTitle;
  if (typeof copy.url === 'string') {
    if (typeof copy.intentMatch !== 'boolean') copy.intentMatch = urlMatchesIntent(copy.url, intent);
    copy.url = originOf(copy.url);
  }
  for (const key of ['previousUrl', 'navigationUrl']) {
    if (typeof copy[key] === 'string') copy[key] = originOf(copy[key]);
  }
  return copy;
}

function isKeywordAligned(url, { terms, needed }) {
  const parsed = parseUrl(url);
  if (!parsed || terms.length === 0) return false;
  return terms.filter(t => addressHasTerm(parsed.text, t)).length >= needed;
}

// Category-aware alignment: some intent categories have a natural set of site
// categories that are aligned even without keyword overlap (e.g. job_search + job_boards)
export const CATEGORY_ALIGNMENT = {
  deep_work:           ['productivity'],
  job_search:          ['job_boards', 'professional_network'],
  coding:              ['code_forge', 'documentation', 'ai_tools'],
  // Forums are not research by default: reddit or Hacker News must earn
  // alignment through intent keywords or an explicit rule.
  // News must show a link to the topic too; a front page is not research.
  research:            ['documentation'],
  learning:            ['documentation', 'code_forge', 'ai_tools'],
  admin:               ['email', 'messaging', 'productivity'],
  communication:       ['messaging', 'email'],
  creative:            ['productivity', 'ai_tools'],
  health:              ['health'],
  shopping:            ['shopping'],
  entertainment_allowed: ['short_video', 'streaming', 'gaming', 'social_media', 'memes'],
};

// Technical Q&A sites are catalogued as forums, but for coding and learning
// they are working references. This is deliberately narrow: other forums
// (reddit, Hacker News) stay subject to the forum policy.
const TECHNICAL_QA_HOSTS = ['stackoverflow.com', 'stackexchange.com', 'superuser.com',
  'serverfault.com', 'askubuntu.com', 'mathoverflow.net', 'forums.developer.apple.com',
  'forum.unity.com', 'discourse.org'];
const TECHNICAL_QA_INTENTS = new Set(['coding', 'learning']);

export function isTechnicalQaHost(hostname) {
  const host = normalizeHostname(hostname);
  return TECHNICAL_QA_HOSTS.some(domain => host === domain || host.endsWith(`.${domain}`));
}

function isCategoryAligned(hostname, intentCategoryId) {
  if (!intentCategoryId || !hostname) return false;
  if (TECHNICAL_QA_INTENTS.has(intentCategoryId) && isTechnicalQaHost(hostname)) return true;
  const siteCat = getSiteCategory(hostname);
  if (!siteCat) return false;
  const aligned = CATEGORY_ALIGNMENT[intentCategoryId] || [];
  return aligned.includes(siteCat.categoryId);
}

// Related corrections cover the marked host and its subdomains, never a
// parent or sibling domain.
export function matchesRelatedHostname(hostname, relatedHostnames) {
  const host = normalizeHostname(hostname);
  if (!host || !Array.isArray(relatedHostnames)) return false;
  return relatedHostnames.some((raw) => {
    const related = normalizeHostname(raw);
    return Boolean(related) && (host === related || host.endsWith(`.${related}`));
  });
}

function isCustomAllowed(hostname, policy) {
  return customRuleDecision(hostname, policy) === 'allow';
}

/**
 * Same alignment rules as evaluatePolicyDrift, plus optional "mark related" hostnames (IL-3).
 * relatedHostnames: bare hostnames the user marked as work-related during override.
 */
export function isUrlAligned(intent, url, policy, relatedHostnames = []) {
  const parsed = parseUrl(url);
  if (!parsed) return false;
  const safePolicy = (policy && typeof policy === 'object' && policy.version === 1)
    ? policy
    : buildDefaultPolicy('deep_work', 'balanced');
  // A user correction is explicit authority, unlike inferred category/keyword matches.
  const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
  if (matchesRelatedHostname(host, relatedHostnames)) return true;
  if (customRuleDecision(host, safePolicy) === 'block') return false;

  return isKeywordAligned(url, topicTerms(intent))
    || isCategoryAligned(parsed.hostname, safePolicy.intentCategoryId);
}

const REASON_LABELS = {
  blocked_category:          'You visited a site your session has blocked.',
  extended_unrelated_dwell:  "You've spent a long time on an unrelated site.",
  rapid_context_switching:   "You've been switching between unrelated tabs rapidly.",
  repeated_unrelated_activity: "Your recent browsing doesn't match your intent.",
  warn_category_dwell:       "You've been on a watched site past your time limit.",
  low_confidence:            'This feels like a drift from your goal.',
};

// page-tracker reports cumulative dwellMs plus the dwellDeltaMs since its last
// report. Sum deltas so each active second counts once; events without a delta
// (older sessions) contribute only their largest cumulative value.
// Events store origins, so dwell is counted per site (origin), not per path.
function recentDwellMs(recentEvents, url) {
  const origin = originOf(url);
  let deltaTotal = 0;
  let legacyMax = 0;
  for (const e of recentEvents) {
    if (e.actionType !== 'PAGE_DWELL' || !origin || originOf(e.url) !== origin) continue;
    if (Number.isFinite(e.dwellDeltaMs)) deltaTotal += Math.max(0, e.dwellDeltaMs);
    else if (Number.isFinite(e.dwellMs)) legacyMax = Math.max(legacyMax, e.dwellMs);
  }
  return deltaTotal + legacyMax;
}

export function evaluatePolicyDrift({
  intent,
  url,
  events = [],
  policy,
  now = Date.now(),
  relatedHostnames = [],
}) {
  const parsed = parseUrl(url);
  if (!parsed) {
    return { shouldIntervene: false, score: 0, reason: 'invalid_url', reasonLabel: '', signals: [] };
  }

  const safePolicy = (policy && typeof policy === 'object' && policy.version === 1)
    ? policy
    : buildDefaultPolicy('deep_work', 'balanced');

  const terms = intentTerms(intent);
  const signals = [];

  const domainDecision = resolveDomainPolicy(parsed.hostname, safePolicy);
  const isAligned = isUrlAligned(intent, url, safePolicy, relatedHostnames);

  // Explicit user rules are authority: a session-related correction or a
  // custom allow suppresses drift enforcement (not the separate time budget),
  // and neither dwell, inferred scoring nor optional AI may overrule them.
  if (matchesRelatedHostname(parsed.hostname, relatedHostnames)) {
    return { shouldIntervene: false, score: 0, reason: 'related_correction', reasonLabel: '', signals, explicit: true };
  }
  if (domainDecision === 'allow' && isCustomAllowed(parsed.hostname, safePolicy)) {
    return { shouldIntervene: false, score: 0, reason: 'explicit_allow', reasonLabel: '', signals, explicit: true };
  }

  // Explicit custom blocks beat automatic alignment; user-related corrections still win.
  if (domainDecision === 'block' && !isAligned) {
    const siteCat = getSiteCategory(parsed.hostname);
    signals.push(siteCat ? `blocked_category:${siteCat.categoryId}` : 'blocked_category');
    const intentCat = INTENT_CATEGORIES.find(c => c.id === safePolicy.intentCategoryId);
    const reasonLabel = (siteCat && intentCat)
      ? `This looks like ${siteCat.label} during ${intentCat.label}.`
      : REASON_LABELS.blocked_category;
    return {
      shouldIntervene: true,
      score: 0.95,
      reason: 'blocked_category',
      reasonLabel,
      signals,
    };
  }

  // Aligned + allowed → no intervention
  if (domainDecision === 'allow' && isAligned) {
    return { shouldIntervene: false, score: 0, reason: 'aligned', reasonLabel: '', signals };
  }

  if (terms.length === 0) {
    return { shouldIntervene: false, score: 0, reason: 'empty_terms', reasonLabel: '', signals };
  }

  // Malformed, future-dated or stale evidence never counts toward drift.
  const recentEvents = (Array.isArray(events) ? events : []).filter(e => (
    e && typeof e === 'object' && Number.isFinite(e.timestamp) &&
    e.timestamp <= now && now - e.timestamp <= 2 * 60 * 1000
  ));
  const unrelated = recentEvents.filter(e => {
    if (!e.url) return false;
    const ep = parseUrl(e.url);
    const keywordMatch = typeof e.intentMatch === 'boolean' ? e.intentMatch : isKeywordAligned(e.url, topicTerms(intent));
    return ep && !keywordMatch && !isCategoryAligned(ep.hostname, safePolicy.intentCategoryId);
  });
  const tabSwitches = recentEvents.filter(e => e.actionType === 'TAB_SWITCH').length;
  const sameDomainLoads = recentEvents.filter(e => {
    const ep = parseUrl(e.url);
    return ep && ep.hostname === parsed.hostname;
  }).length;
  const dwellForUrl = recentDwellMs(recentEvents, url);

  // +0.1 base for being on an unaligned domain
  let score = isAligned ? 0 : 0.1;

  // +0.35 for 3+ unrelated events in 2 min
  if (unrelated.length >= 3) { score += 0.35; signals.push(`unrelated_events:${unrelated.length}`); }
  // +0.25 for 4+ tab switches in 2 min
  if (tabSwitches >= 4) { score += 0.25; signals.push(`tab_switches:${tabSwitches}`); }
  // +0.2 for 2+ loads of same unaligned domain
  if (!isAligned && sameDomainLoads >= 2) { score += 0.2; signals.push(`repeated_domain:${parsed.hostname}`); }

  if (dwellForUrl > 0) signals.push(`dwell:${Math.round(dwellForUrl / 1000)}s`);

  // Warn category behavior
  if (domainDecision === 'warn' && !isAligned) {
    // +0.2 for dwell >= 60s on warn site
    if (dwellForUrl >= DWELL_DISTRACTION_MS) score += 0.2;
    // floor at threshold for dwell >= 120s on warn site
    if (dwellForUrl >= DWELL_UNALIGNED_MS) {
      score = Math.max(score, DRIFT_CONFIDENCE_THRESHOLD);
      signals.push('warn_dwell_exceeded');
    }
  }

  // Extended unaligned dwell on any site → floor at threshold
  if (!isAligned && dwellForUrl >= DWELL_UNALIGNED_MS) {
    score = Math.max(score, DRIFT_CONFIDENCE_THRESHOLD);
  }

  score = Math.min(score, 1);

  let reason = 'low_confidence';
  if (score >= DRIFT_CONFIDENCE_THRESHOLD) {
    if (tabSwitches >= 4) reason = 'rapid_context_switching';
    else if (dwellForUrl >= DWELL_UNALIGNED_MS) reason = 'extended_unrelated_dwell';
    else reason = 'repeated_unrelated_activity';
  }

  return {
    shouldIntervene: score >= DRIFT_CONFIDENCE_THRESHOLD,
    score,
    reason,
    reasonLabel: REASON_LABELS[reason] || '',
    signals,
  };
}

// ── Migration ──────────────────────────────────────────────────────────

const DEFAULT_LEGACY_DOMAINS = new Set([
  'twitter.com', 'x.com', 'facebook.com', 'reddit.com',
  'instagram.com', 'youtube.com', 'netflix.com', 'tiktok.com',
]);

const LEGACY_HOSTNAME_RE = /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/;

export function migrateLegacyDistractionSites(customDistractionSites) {
  const list = Array.isArray(customDistractionSites) ? customDistractionSites : [];
  const base = buildDefaultPolicy('deep_work', 'balanced');

  if (list.length === 0) return base;

  const isDefaultList = list.length === DEFAULT_LEGACY_DOMAINS.size &&
    list.every(d => DEFAULT_LEGACY_DOMAINS.has(String(d).replace(/^www\./, '').toLowerCase()));

  if (isDefaultList) return base;

  // Every legacy entry was an always-block site. Keep it unless the default
  // category policy already blocks it (github.com is allowed by default, so a
  // legacy GitHub block must survive). Drop malformed entries.
  const customBlocks = new Set();
  for (const entry of list) {
    const n = normalizeHostname(String(entry ?? '').trim());
    if (!LEGACY_HOSTNAME_RE.test(n)) continue;
    const category = DOMAIN_TO_CATEGORY.get(n);
    if (category && base.categoryPolicies[category] === 'block') continue;
    customBlocks.add(n);
  }
  base.customBlockDomains = [...customBlocks].slice(0, 200);
  return base;
}
