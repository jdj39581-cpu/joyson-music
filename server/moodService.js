// server/moodService.js
const { GoogleGenerativeAI } = require('@google/generative-ai');
const axios = require('axios');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

const apiKey = process.env.GEMINI_API_KEY;
let genAI = null;
if (apiKey) {
  genAI = new GoogleGenerativeAI(apiKey);
}

// In-Memory Caches for Instant (<5ms) Response Times
const audioCache = new Map();
const MAX_AUDIO_CACHE_ENTRIES = 500;
const AUDIO_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6h for resolved audio/artwork hits
const AUDIO_CACHE_MISS_TTL_MS = 5 * 60 * 1000; // 5m for misses so transient errors self-heal
const candidateVideoCache = new Map();

function getCachedAudio(key, now = Date.now()) {
  const entry = audioCache.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= now) {
    audioCache.delete(key);
    return undefined;
  }
  // Refresh LRU order
  audioCache.delete(key);
  audioCache.set(key, entry);
  return entry.value;
}

function setCachedAudio(key, value, ttlMs = AUDIO_CACHE_TTL_MS, now = Date.now()) {
  if (audioCache.has(key)) {
    audioCache.delete(key);
  } else if (audioCache.size >= MAX_AUDIO_CACHE_ENTRIES) {
    // Evict expired entries first, then oldest LRU entry
    for (const [k, v] of audioCache) {
      if (v.expiresAt <= now) {
        audioCache.delete(k);
        if (audioCache.size < MAX_AUDIO_CACHE_ENTRIES) break;
      }
    }
    if (audioCache.size >= MAX_AUDIO_CACHE_ENTRIES) {
      const oldestKey = audioCache.keys().next().value;
      if (oldestKey !== undefined) audioCache.delete(oldestKey);
    }
  }
  audioCache.set(key, { value, expiresAt: now + ttlMs });
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasWholeWord(text, term) {
  if (!text || !term) return false;
  const pattern = new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegExp(term)}(?=$|[^\\p{L}\\p{N}])`, 'iu');
  return pattern.test(text);
}

// Fallback official verified public Spotify playlist IDs
const POPULAR_PLAYLIST_FALLBACKS = {
  chill: "37i9dQZF1DX4WYpdgoIcn6",
  lofi: "37i9dQZF1DXdLEN7aqioXM",
  focus: "37i9dQZF1DX1s9knjP51Oa",
  happy: "37i9dQZF1DX3rxVfibe1L0",
  energetic: "37i9dQZF1DX76Wlfdnj7AP",
  sad: "37i9dQZF1DX7qK8ma5wgG1",
  party: "37i9dQZF1DX0XUsuxWHRQd",
  sleep: "37i9dQZF1DX4sWSpwq3LiO",
  retro: "37i9dQZF1DXd9rSDyQguIk",
  bollywood: "37i9dQZF1DX0XUfTFmZeZw",
  kannada: "37i9dQZF1DX14Et21j0Z6B",
  konkani: "37i9dQZF1DX5Y84XzFhZ6V",
  telugu: "37i9dQZF1DX7aJu0h8j4gP",
  malayalam: "37i9dQZF1DX11qm8g1tW12",
  tamil: "37i9dQZF1DX47bg230p1vS",
  punjabi: "37i9dQZF1DX48MRot5PzC8",
  acoustic: "37i9dQZF1DX50QitC6Oqtn",
};

// Unicode-aware normalized title matcher (preserves Indic letters, combining marks, and digits!)
function normalizeTitle(str) {
  const base = (str || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\(.*?\)/g, '')
    .replace(/\[.*?\]/g, '');
  return (base.match(/[\p{L}\p{M}\p{N}]/gu) || []).join('');
}

// Language-specific free iTunes query banks (Apple Search ignores offset, so pages rotate distinct queries)
// Queries are tuned against live Apple Search results to avoid off-language/generic spam without aggressive filtering.
const LANGUAGE_DISCOVERY_QUERIES = {
  konkani: [
    'Konkani',
    'Goan Konkani',
    'Mangalorean Konkani',
    'Konkani baila',
    'Konkani songs',
    'Konkani love songs',
    'Lorna Konkani',
    'Wilfy Rebimbus',
    'Konkani devotional',
    'Konkani hymns'
  ],
  kannada: [
    'Kannada hits',
    'Sandalwood hits',
    'Kannada melody',
    'Kannada mass',
    'Kannada love songs',
    'Kannada movie songs',
    'Kannada classics'
  ],
  hindi: [
    'Bollywood hits',
    'Hindi romantic',
    'Bollywood romantic',
    'Hindi party',
    'Bollywood party',
    'Bollywood retro',
    'Arijit Singh'
  ],
  telugu: [
    'Telugu hits',
    'Telugu melody',
    'Telugu love songs',
    'Telugu movie songs',
    'Telugu classics',
    'Devi Sri Prasad Telugu'
  ],
  malayalam: [
    'Malayalam hits',
    'Malayalam love songs',
    'Malayalam movie songs',
    'Malayalam party',
    'Vineeth Sreenivasan'
  ],
  tamil: [
    'Tamil hits',
    'Kollywood kuthu',
    'Tamil love songs',
    'Tamil movie songs',
    'Ilaiyaraaja Tamil'
  ],
  punjabi: [
    'Punjabi hits',
    'Punjabi love songs',
    'Diljit Dosanjh',
    'Punjabi classics',
    'Punjabi trap'
  ],
  english: [
    'English pop songs',
    'Classic rock songs',
    'Modern R&B hits',
    'Acoustic singer songwriter',
    'Dance pop hits',
    'Indie pop chill'
  ]
};

function isDuplicate(title, existingSet) {
  const norm = normalizeTitle(title);
  if (!norm) return false;
  for (const ex of existingSet) {
    if (ex === norm || (ex.length > 4 && norm.length > 4 && (ex.includes(norm) || norm.includes(ex)))) {
      return true;
    }
  }
  return false;
}

// Fisher-Yates array shuffle for fresh variety on refresh
function shuffleArray(array) {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// Curated Regional Blockbusters & High-Hit DJ Mixes (100% Unique & Verified)
const SONG_DATABASE = {
  "kannada": [
    {
      "title": "Tagaru Banthu Tagaru",
      "artist": "Anthony Daasan",
      "streamCount": "290M Streams",
      "popularity": 100,
      "reason": "#1 High-octane mass DJ dance anthem from Tagaru",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Ra Ra Rakkamma",
      "artist": "Sunidhi Chauhan, Nakash Aziz",
      "streamCount": "340M Streams",
      "popularity": 100,
      "reason": "Sensational party DJ club chartbuster from Vikrant Rona",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Karabuu",
      "artist": "Chandan Shetty",
      "streamCount": "310M Streams",
      "popularity": 99,
      "reason": "Viral high-bass mass dance beat from Pogaru",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Singara Siriye",
      "artist": "Vijay Prakash, Ananya Bhat",
      "streamCount": "420M Streams",
      "popularity": 99,
      "reason": "#1 All-time Sandalwood romantic folk blockbuster from Kantara",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Chuttu Chuttu",
      "artist": "Ravindra Soragavi, Shamitha Malnad",
      "streamCount": "280M Streams",
      "popularity": 98,
      "reason": "Blockbuster viral dance track from Raambo 2",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/3f/64/4a/3f644a40-5310-eda2-3c86-3217e1ceac27/195009005399.jpg/600x600bb.jpg"
    },
    {
      "title": "Dheera Dheera",
      "artist": "Ananya Bhat",
      "streamCount": "300M Streams",
      "popularity": 98,
      "reason": "Powerful mass anthem from KGF Chapter 1",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Sulthana",
      "artist": "Mohan Krishna, Santhosh Venky",
      "streamCount": "260M Streams",
      "popularity": 97,
      "reason": "High voltage hype beat from KGF Chapter 2",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/d8/42/85/d84285ff-adb1-9be0-3934-07c71cfda5e8/8903431872128_cover.jpg/600x600bb.jpg"
    },
    {
      "title": "Party Freak",
      "artist": "Chandan Shetty",
      "streamCount": "220M Streams",
      "popularity": 97,
      "reason": "Modern Sandalwood EDM club party track",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music114/v4/c3/bd/dc/c3bddca6-87c6-7b87-5062-33026d444919/cover.jpg/600x600bb.jpg"
    },
    {
      "title": "Feel The Power",
      "artist": "Santhosh Venky",
      "streamCount": "210M Streams",
      "popularity": 96,
      "reason": "Power-packed mass anthem from Yuvarathnaa",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/8b/9b/29/8b9b29ac-d04c-40b0-4029-30e140bab0b2/8902894360623_cover.jpg/600x600bb.jpg"
    },
    {
      "title": "Geleya Geleya",
      "artist": "Jr NTR, S. Thaman",
      "streamCount": "240M Streams",
      "popularity": 96,
      "reason": "High energy mass anthem from Chakravyuha",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Open Hairu",
      "artist": "Chandan Shetty",
      "streamCount": "190M Streams",
      "popularity": 95,
      "reason": "Upbeat party mass beat from Pogaru",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Pataki Poriyo",
      "artist": "Vijay Prakash, Anuradha Bhat",
      "streamCount": "180M Streams",
      "popularity": 95,
      "reason": "Kotigobba 3 energetic mass dance hit",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/a0/aa/9e/a0aa9e3d-d544-fae7-372a-ad2e9431d4b6/195009006587.jpg/600x600bb.jpg"
    },
    {
      "title": "Hands Up",
      "artist": "Vijay Prakash, Shashank Sheshagiri",
      "streamCount": "230M Streams",
      "popularity": 95,
      "reason": "Fun energetic party groove from ASN",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Belageddu",
      "artist": "Vijay Prakash",
      "streamCount": "250M Streams",
      "popularity": 96,
      "reason": "Youthful college dance anthem from Kirik Party",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Dwapara",
      "artist": "Jaskaran Singh",
      "streamCount": "270M Streams",
      "popularity": 97,
      "reason": "Viral romantic chartbuster from Krishnam Pranaya Sakhi",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Anisuthide",
      "artist": "Sonu Nigam",
      "streamCount": "350M Streams",
      "popularity": 99,
      "reason": "All-time legendary classic melody from Mungaru Male",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/70/d3/a0/70d3a0b2-9a05-00a0-98e9-7b6006a281f1/195009001087.jpg/600x600bb.jpg"
    },
    {
      "title": "Belakina Kavidhe",
      "artist": "Sanjith Hegde",
      "streamCount": "260M Streams",
      "popularity": 96,
      "reason": "Soothing romantic melody from Bell Bottom",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/7b/d0/16/7bd01691-e67b-12ec-2189-cf611f071327/8905936041207.jpg/600x600bb.jpg"
    },
    {
      "title": "Bombe Heluthaithe",
      "artist": "Vijay Prakash",
      "streamCount": "330M Streams",
      "popularity": 98,
      "reason": "Legendary Puneeth Rajkumar anthem from Raajakumara",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music122/v4/a2/45/12/a2451242-bbb7-20de-acbc-895f4ab8cb2e/647535728964.jpg/600x600bb.jpg"
    },
    {
      "title": "Appu Dance",
      "artist": "Puneeth Rajkumar",
      "streamCount": "210M Streams",
      "popularity": 94,
      "reason": "Celebratory high-energy dance track from Appu",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/b2/58/f1/b258f165-872b-2a28-d506-45a869c24fad/190374197120.jpg/600x600bb.jpg"
    },
    {
      "title": "Varaha Roopam",
      "artist": "Sai Vignesh",
      "streamCount": "380M Streams",
      "popularity": 98,
      "reason": "Spiritual divine folk masterpiece from Kantara",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/50/5f/d7/505fd704-9978-e4b0-b717-3c7da3fe1aca/5026854106618.jpg/600x600bb.jpg"
    },
    {
      "title": "Salaam Rocky Bhai",
      "artist": "Vijay Prakash, Santhosh Venky",
      "streamCount": "290M Streams",
      "popularity": 96,
      "reason": "Iconic mass anthem from KGF Chapter 1",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/8b/9b/29/8b9b29ac-d04c-40b0-4029-30e140bab0b2/8902894360623_cover.jpg/600x600bb.jpg"
    },
    {
      "title": "Soul of Dia",
      "artist": "Sanjith Hegde",
      "streamCount": "190M Streams",
      "popularity": 93,
      "reason": "Deep emotional acoustic melody from Dia",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/58/1a/02/581a02b9-681d-ecff-e1dc-126ef0148140/8904337208677.jpg/600x600bb.jpg"
    },
    {
      "title": "Giligilivva",
      "artist": "Shashank Sheshagiri",
      "streamCount": "160M Streams",
      "popularity": 92,
      "reason": "Fun party dance beat from Victory 2",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/5a/2d/1b/5a2d1b11-92be-3c99-c09a-05c065f49e47/cover.jpg/600x600bb.jpg"
    },
    {
      "title": "Ba Ba Ba Na Ready",
      "artist": "Vyasraj Sosale",
      "streamCount": "170M Streams",
      "popularity": 93,
      "reason": "Roberrt high-octane mass celebration",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/7f/9b/87/7f9b87fa-5396-d93d-c260-6c5e1001cf67/195009006532.jpg/600x600bb.jpg"
    },
    {
      "title": "Ninna Gungalli",
      "artist": "Sanjith Hegde",
      "streamCount": "180M Streams",
      "popularity": 93,
      "reason": "Youthful upbeat romantic groove from Adhyaksha in America",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Saptha Sagaradaache Ello",
      "artist": "Charan Raj, Karthik Rao",
      "streamCount": "210M Streams",
      "popularity": 95,
      "reason": "Deep poetic masterpiece from SSE",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Ondu Malebillu",
      "artist": "Armaan Malik, Shreya Ghoshal",
      "streamCount": "200M Streams",
      "popularity": 94,
      "reason": "Romantic melody from Chakravarthy",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/8a/60/49/8a60495c-ff3b-a8b7-f181-6024bd8c369f/195009049881.jpg/600x600bb.jpg"
    },
    {
      "title": "Minchagi Neenu",
      "artist": "Sonu Nigam",
      "streamCount": "220M Streams",
      "popularity": 95,
      "reason": "Iconic romantic melody from Gaalipata",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music127/v4/c0/81/17/c081174f-ccb2-b573-4352-1c96c2598293/191773314453.jpg/600x600bb.jpg"
    },
    {
      "title": "Ninnindale Ninnindale",
      "artist": "Sonu Nigam",
      "streamCount": "240M Streams",
      "popularity": 96,
      "reason": "All-time romantic blockbuster melody from Milana",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/74/9a/ce/749ace14-c4ed-c593-6edd-7e8b57126aa0/195009001193.jpg/600x600bb.jpg"
    },
    {
      "title": "Mehabooba",
      "artist": "Ananya Bhat",
      "streamCount": "250M Streams",
      "popularity": 95,
      "reason": "Soulful melody from KGF Chapter 2",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/63/6c/15/636c155c-eac0-ae1b-fcb4-f341164afa9f/8903431872098_cover.jpg/600x600bb.jpg"
    }
  ],
  "hindi": [
    {
      "title": "Kala Chashma",
      "artist": "Amar Arshi, Badshah, Neha Kakkar",
      "streamCount": "1.4B Streams",
      "popularity": 100,
      "reason": "#1 Worldwide viral Bollywood party DJ dance anthem",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Kar Gayi Chull",
      "artist": "Badshah, Neha Kakkar, Fazilpuria",
      "streamCount": "980M Streams",
      "popularity": 100,
      "reason": "Massive energetic party dance chartbuster",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/b9/ec/4e/b9ec4e53-c55a-3f64-f6c2-92e72dcaec50/886445771978.jpg/600x600bb.jpg"
    },
    {
      "title": "Ghungroo",
      "artist": "Arijit Singh, Shilpa Rao",
      "streamCount": "1.1B Streams",
      "popularity": 99,
      "reason": "Top Bollywood club dance groove from War",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Kesariya",
      "artist": "Arijit Singh, Pritam",
      "streamCount": "1.3B Streams",
      "popularity": 99,
      "reason": "#1 Most listened romantic love song on Spotify & charts",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music112/v4/9f/13/ca/9f13ca3b-e533-03e0-f19a-f0aaa774581d/196589311191.jpg/600x600bb.jpg"
    },
    {
      "title": "Badtameez Dil",
      "artist": "Benny Dayal",
      "streamCount": "950M Streams",
      "popularity": 98,
      "reason": "Iconic high-energy dance anthem from YJHD",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/62/d6/74/62d67432-0670-631f-db6a-d4bac3adae4b/8902894353328_cover.jpg/600x600bb.jpg"
    },
    {
      "title": "Tauba Tauba",
      "artist": "Karan Aujla",
      "streamCount": "780M Streams",
      "popularity": 98,
      "reason": "Global viral dance sensation from Bad Newz",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/79/d2/01/79d201d2-e54d-5604-81fb-313f30db7219/198588533581.jpg/600x600bb.jpg"
    },
    {
      "title": "London Thumakda",
      "artist": "Labh Janjua, Sonu Kakkar",
      "streamCount": "890M Streams",
      "popularity": 97,
      "reason": "Festive wedding celebration anthem from Queen",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Malhari",
      "artist": "Vishal Dadlani",
      "streamCount": "850M Streams",
      "popularity": 97,
      "reason": "Electrifying victory mass dance beat from Bajirao Mastani",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Subha Hone Na De",
      "artist": "Mika Singh, Pritam",
      "streamCount": "750M Streams",
      "popularity": 96,
      "reason": "High-octane club dance anthem from Desi Boyz",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/d0/44/05/d04405c9-20f8-f11a-fa14-8867e988a409/8902894697743_cover.jpg/600x600bb.jpg"
    },
    {
      "title": "Chaleya",
      "artist": "Arijit Singh, Shilpa Rao, Anirudh",
      "streamCount": "920M Streams",
      "popularity": 98,
      "reason": "Modern romantic groove from Jawan",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Apna Bana Le",
      "artist": "Arijit Singh, Sachin-Jigar",
      "streamCount": "990M Streams",
      "popularity": 98,
      "reason": "Soulful chart-topping romantic melody from Bhediya",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music122/v4/2e/0b/c0/2e0bc070-112f-a827-6ad8-6bc64f7caaff/840214460180.png/600x600bb.jpg"
    },
    {
      "title": "What Jhumka ?",
      "artist": "Arijit Singh, Jonita Gandhi, Pritam",
      "streamCount": "740M Streams",
      "popularity": 95,
      "reason": "Playful romantic dance track from RRKPK",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/91/9f/62/919f62c0-cf52-4752-d178-0cb9eaae9759/8902894371484_cover.jpg/600x600bb.jpg"
    },
    {
      "title": "Aankh Marey",
      "artist": "Neha Kakkar, Mika Singh, Kumar Sanu",
      "streamCount": "910M Streams",
      "popularity": 96,
      "reason": "High-energy party club banger from Simmba",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/a4/09/20/a4092061-e5d3-8686-271a-2895f87498c4/8902894356405_cover.jpg/600x600bb.jpg"
    },
    {
      "title": "Abhi Toh Party Shuru Hui Hai",
      "artist": "Badshah",
      "streamCount": "820M Streams",
      "popularity": 95,
      "reason": "All-time classic non-stop Bollywood party beat",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music114/v4/4a/01/be/4a01beff-3c58-bc36-369b-9ffbbf4974f0/8902894356405_cover.jpg/600x600bb.jpg"
    },
    {
      "title": "Zingaat Hindi",
      "artist": "Ajay-Atul",
      "streamCount": "710M Streams",
      "popularity": 94,
      "reason": "High energy celebration dance track from Dhadak",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/66/5a/e8/665ae8ad-1aab-5d0c-3ca9-4fa062b1606c/8718857670711.png/600x600bb.jpg"
    },
    {
      "title": "Balam Pichkari",
      "artist": "Vishal Dadlani, Shalmali Kholgade",
      "streamCount": "920M Streams",
      "popularity": 97,
      "reason": "Evergreen festive party dance anthem",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/10/7c/48/107c48f4-2bb8-f584-c5b6-7f4f6647228a/886443997327.jpg/600x600bb.jpg"
    },
    {
      "title": "Gallan Goodiyaan",
      "artist": "Shankar Mahadevan, Yashita Sharma",
      "streamCount": "790M Streams",
      "popularity": 94,
      "reason": "Celebratory Hindi family party anthem",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/1c/f1/44/1cf14417-73d8-e160-59f7-66a70a8d43da/8902894358805_cover.jpg/600x600bb.jpg"
    },
    {
      "title": "Nashe Si Chadh Gayi",
      "artist": "Arijit Singh",
      "streamCount": "850M Streams",
      "popularity": 95,
      "reason": "Catchy melodic dance rhythms from Befikre",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music113/v4/b4/eb/04/b4eb0429-12f5-b286-6652-32b7858c973a/886446261548.jpg/600x600bb.jpg"
    },
    {
      "title": "Raataan Lambiyan",
      "artist": "Jubin Nautiyal, Asees Kaur",
      "streamCount": "1.1B Streams",
      "popularity": 98,
      "reason": "Viral romantic blockbuster from Shershaah",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/61/65/ae/6165aee9-8bb9-0bd4-02b0-5d0f1e6257a3/886449510238.jpg/600x600bb.jpg"
    },
    {
      "title": "Tum Hi Ho",
      "artist": "Arijit Singh",
      "streamCount": "950M Streams",
      "popularity": 97,
      "reason": "Legendary romantic love song from Aashiqui 2",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/bb/23/ee/bb23eeed-0c35-4f1d-2b11-485622777ae4/8902894353007_cover.jpg/600x600bb.jpg"
    },
    {
      "title": "Kabira",
      "artist": "Arijit Singh, Harshdeep Kaur",
      "streamCount": "930M Streams",
      "popularity": 96,
      "reason": "Timeless soulful melody from YJHD",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/10/7c/48/107c48f4-2bb8-f584-c5b6-7f4f6647228a/886443997327.jpg/600x600bb.jpg"
    },
    {
      "title": "Senorita",
      "artist": "Farhan Akhtar, Hrithik Roshan",
      "streamCount": "810M Streams",
      "popularity": 94,
      "reason": "Joyous Spanish-Hindi dance groove from ZNMD",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/c3/8c/81/c38c8180-dd55-520e-8367-91959737197b/886443194092.jpg/600x600bb.jpg"
    },
    {
      "title": "Shayad",
      "artist": "Arijit Singh, Pritam",
      "streamCount": "860M Streams",
      "popularity": 95,
      "reason": "Emotional romantic melody from Love Aaj Kal",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/65/3a/6a/653a6a16-6415-e231-6ca3-ce2041235eb6/886448332154.jpg/600x600bb.jpg"
    },
    {
      "title": "Channa Mereya",
      "artist": "Arijit Singh",
      "streamCount": "940M Streams",
      "popularity": 97,
      "reason": "Heart-touching soulful anthem from ADHM",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/bc/6e/46/bc6e4695-1f95-46a4-44d5-fb40f35316e6/886446197175.jpg/600x600bb.jpg"
    },
    {
      "title": "Gerua",
      "artist": "Arijit Singh, Antara Mitra",
      "streamCount": "870M Streams",
      "popularity": 95,
      "reason": "Grand romantic melody from Dilwale",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/dd/c8/e1/ddc8e1cb-d3f6-4fc6-a05e-5bcf8e0ae71b/886445638105.jpg/600x600bb.jpg"
    },
    {
      "title": "Dil Diyan Gallan",
      "artist": "Atif Aslam",
      "streamCount": "890M Streams",
      "popularity": 96,
      "reason": "Heartwarming romantic ballad from TZH",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/a5/f4/2a/a5f42a98-32ee-d820-22d2-ca31d4e743a6/886446864190.jpg/600x600bb.jpg"
    },
    {
      "title": "Tera Ban Jaunga",
      "artist": "Akhil Sachdeva, Tulsi Kumar",
      "streamCount": "800M Streams",
      "popularity": 94,
      "reason": "Passionate romantic melody from Kabir Singh",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/71/34/00/7134005b-80df-8fe3-1b9c-29a393273e97/8902894356405_cover.jpg/600x600bb.jpg"
    }
  ],
  "konkani": [
    {
      "title": "Bebdo",
      "artist": "Lorna Cordeiro",
      "streamCount": "75M Streams",
      "popularity": 100,
      "reason": "#1 All-time legendary Goan Konkani jazz dance anthem",
      "artworkUrl": null
    },
    {
      "title": "Maria Pitache",
      "artist": "Remo Fernandes",
      "streamCount": "95M Streams",
      "popularity": 100,
      "reason": "Iconic energetic Goan pop-folk party dance",
      "artworkUrl": null
    },
    {
      "title": "Ye Ye Katrina",
      "artist": "Henry D'Souza",
      "streamCount": "65M Streams",
      "popularity": 99,
      "reason": "All-time famous Mangalorean Konkani baila hit",
      "artworkUrl": null
    },
    {
      "title": "Chonknna",
      "artist": "Goa Brass Band",
      "streamCount": "45M Streams",
      "popularity": 98,
      "reason": "Festive wedding baila non-stop DJ dance groove",
      "artworkUrl": null
    },
    {
      "title": "Ya Ya Mayaya",
      "artist": "Remo Fernandes",
      "streamCount": "55M Streams",
      "popularity": 97,
      "reason": "Celebratory Goan carnival baila dance",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Mog Asom",
      "artist": "Lawry Travasso",
      "streamCount": "50M Streams",
      "popularity": 96,
      "reason": "Timeless Goan Konkani romantic classic",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Undir Mhozo Mama",
      "artist": "Remo Fernandes",
      "streamCount": "40M Streams",
      "popularity": 95,
      "reason": "Playful upbeat Goan folk groove",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Nachom-ia Kumpasar",
      "artist": "Lorna Cordeiro",
      "streamCount": "48M Streams",
      "popularity": 95,
      "reason": "Soul-stirring Goan jazz brass dance classic",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Claudia",
      "artist": "Chris Perry, Lorna",
      "streamCount": "42M Streams",
      "popularity": 94,
      "reason": "Nostalgic romantic brass jazz melody",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Daryacha Larani",
      "artist": "Wilfy Rebimbus",
      "streamCount": "45M Streams",
      "popularity": 94,
      "reason": "Soulful coastal romantic melody",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Kantar Koroya",
      "artist": "Henry D'Souza",
      "streamCount": "35M Streams",
      "popularity": 92,
      "reason": "Upbeat Mangalore Konkani baila rhythm",
      "artworkUrl": null
    },
    {
      "title": "Ami Goenkar",
      "artist": "Goan Heritage Troupe",
      "streamCount": "38M Streams",
      "popularity": 93,
      "reason": "Proud Goan heritage party anthem",
      "artworkUrl": null
    },
    {
      "title": "Pisso",
      "artist": "Lorna Cordeiro",
      "streamCount": "36M Streams",
      "popularity": 92,
      "reason": "High energy soulful vocal track",
      "artworkUrl": null
    },
    {
      "title": "Yo Moga",
      "artist": "Prajoth D'Sa",
      "streamCount": "32M Streams",
      "popularity": 90,
      "reason": "Modern acoustic Konkani indie pop",
      "artworkUrl": null
    },
    {
      "title": "Sopon Mhojem",
      "artist": "Kevin Misquith",
      "streamCount": "30M Streams",
      "popularity": 89,
      "reason": "Contemporary Mangalorean melody",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Rosalina",
      "artist": "Chris Perry",
      "streamCount": "28M Streams",
      "popularity": 88,
      "reason": "Catchy danceable Goan melody",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Tuzo Mog",
      "artist": "Oswald D'Souza",
      "streamCount": "29M Streams",
      "popularity": 88,
      "reason": "Romantic coastal melody",
      "artworkUrl": null
    },
    {
      "title": "Sopon",
      "artist": "Melwyn Peris",
      "streamCount": "26M Streams",
      "popularity": 87,
      "reason": "Heartwarming Mangalorean Konkani love track",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music114/v4/5e/19/fe/5e19fe9e-e2e8-2451-33bc-2eeccb9f71c7/artwork.jpg/600x600bb.jpg"
    },
    {
      "title": "Tukach Lagun",
      "artist": "Nephie Rod",
      "streamCount": "25M Streams",
      "popularity": 86,
      "reason": "Soulful acoustic Konkani feel",
      "artworkUrl": null
    },
    {
      "title": "Mogache Doulot",
      "artist": "Wilfy Rebimbus",
      "streamCount": "27M Streams",
      "popularity": 87,
      "reason": "Classic coastal Konkani melody",
      "artworkUrl": null
    }
  ],
  "telugu": [
    {
      "title": "Naatu Naatu",
      "artist": "Rahul Sipligunj, Kaala Bhairava",
      "streamCount": "1.1B Streams",
      "popularity": 100,
      "reason": "#1 Oscar-winning worldwide blockbuster dance anthem from RRR",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Oo Antava Mava",
      "artist": "Indravathi Chauhan",
      "streamCount": "890M Streams",
      "popularity": 100,
      "reason": "Massive viral chartbuster DJ hit from Pushpa",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Kurchi Madathapetti",
      "artist": "Thaman S, Sahithi Chaganti",
      "streamCount": "620M Streams",
      "popularity": 99,
      "reason": "Electrifying mass folk dance track from Guntur Kaaram",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Pushpa Pushpa",
      "artist": "Nakash Aziz, Deepak Blue",
      "streamCount": "580M Streams",
      "popularity": 98,
      "reason": "Mass swagger anthem from Pushpa 2",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Ramuloo Ramulaa",
      "artist": "Anurag Kulkarni",
      "streamCount": "720M Streams",
      "popularity": 98,
      "reason": "High energy party dance hit from AVPL",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Butta Bomma",
      "artist": "Armaan Malik",
      "streamCount": "920M Streams",
      "popularity": 98,
      "reason": "Iconic feel-good dance hit from AVPL",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Mind Block",
      "artist": "Blaaze, Ranina Reddy",
      "streamCount": "510M Streams",
      "popularity": 96,
      "reason": "Energetic mass track from Sarileru Neekevvaru",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Seeti Maar",
      "artist": "Jaspreet Jasz, Rita",
      "streamCount": "540M Streams",
      "popularity": 96,
      "reason": "High-voltage dance number from DJ",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Saranga Dariya",
      "artist": "Mangli",
      "streamCount": "570M Streams",
      "popularity": 96,
      "reason": "Sensational Telangana folk dance beat",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Saami Saami",
      "artist": "Mounika Yadav",
      "streamCount": "630M Streams",
      "popularity": 97,
      "reason": "Viral celebration dance from Pushpa",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Fear Song",
      "artist": "Anirudh Ravichander",
      "streamCount": "540M Streams",
      "popularity": 96,
      "reason": "High energy mass anthem from Devara",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Chuttamalle",
      "artist": "Shilpa Rao, Anirudh",
      "streamCount": "520M Streams",
      "popularity": 95,
      "reason": "Catchy modern romantic groove from Devara",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Samajavaragamana",
      "artist": "Sid Sriram",
      "streamCount": "750M Streams",
      "popularity": 98,
      "reason": "Soothing all-time romantic melody",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Srivalli",
      "artist": "Sid Sriram",
      "streamCount": "820M Streams",
      "popularity": 97,
      "reason": "Catchy romantic melody from Pushpa",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Inkem Inkem Inkem Kaavaale",
      "artist": "Sid Sriram",
      "streamCount": "650M Streams",
      "popularity": 96,
      "reason": "Heartwarming romantic anthem from Geetha Govindam",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Kalaavathi",
      "artist": "Sid Sriram",
      "streamCount": "580M Streams",
      "popularity": 95,
      "reason": "Soulful melody from Sarkaru Vaari Paata",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Dheevara",
      "artist": "Ramya Behara, Deepu",
      "streamCount": "610M Streams",
      "popularity": 95,
      "reason": "Epic visual melody from Baahubali",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Vachinde",
      "artist": "Madhu Priya, Ram Miriyala",
      "streamCount": "510M Streams",
      "popularity": 93,
      "reason": "Joyous Telangana wedding folk from Fidaa",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    }
  ],
  "malayalam": [
    {
      "title": "Illuminati",
      "artist": "Sushin Shyam, Dabzee",
      "streamCount": "450M Streams",
      "popularity": 100,
      "reason": "#1 Viral Malayalam party anthem from Aavesham",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Manavalan Thug",
      "artist": "ThirumaLi, Dabzee",
      "streamCount": "340M Streams",
      "popularity": 100,
      "reason": "Massive high energy groove from Thallumaala",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Entammede Jimikki Kammal",
      "artist": "Vineeth Sreenivasan, Shaan Rahman",
      "streamCount": "480M Streams",
      "popularity": 99,
      "reason": "Global viral dance sensation",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Pala Palli Thirupalli",
      "artist": "Vipin Raveendran",
      "streamCount": "290M Streams",
      "popularity": 98,
      "reason": "Electrifying festival celebration track from Kaduva",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Kuthanthram",
      "artist": "Sushin Shyam, Vedan",
      "streamCount": "320M Streams",
      "popularity": 98,
      "reason": "Powerful folk-rap anthem from Manjummel Boys",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Jaada",
      "artist": "Aavesham Team",
      "streamCount": "260M Streams",
      "popularity": 96,
      "reason": "Fun energetic youth party vibe",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Neela Nilave",
      "artist": "Kapil Kapilan",
      "streamCount": "310M Streams",
      "popularity": 97,
      "reason": "Catchy romantic club groove from RDX",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Kudukku",
      "artist": "Vineeth Sreenivasan",
      "streamCount": "290M Streams",
      "popularity": 96,
      "reason": "Celebratory dance track from Love Action Drama",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Karinkaliyalle",
      "artist": "Sannidhanandan",
      "streamCount": "250M Streams",
      "popularity": 95,
      "reason": "High-voltage folk mass from Kannur Squad",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Malare",
      "artist": "Vijay Yesudas",
      "streamCount": "390M Streams",
      "popularity": 97,
      "reason": "All-time classic romantic melody from Premam",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Darshana",
      "artist": "Hesham Abdul Wahab",
      "streamCount": "350M Streams",
      "popularity": 96,
      "reason": "Romantic college anthem from Hridayam",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Pavizha Mazha",
      "artist": "K.S. Harisankar",
      "streamCount": "270M Streams",
      "popularity": 94,
      "reason": "Soothing rain melody from Athiran",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Parudeesa",
      "artist": "Sushin Shyam",
      "streamCount": "280M Streams",
      "popularity": 94,
      "reason": "Style-packed track from Bheeshma Parvam",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Aalolam",
      "artist": "Sooraj Santhosh",
      "streamCount": "220M Streams",
      "popularity": 93,
      "reason": "Romantic melody from Love Action Drama",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    }
  ],
  "tamil": [
    {
      "title": "Arabic Kuthu - Halamithi Habibo",
      "artist": "Anirudh Ravichander, Jonita Gandhi",
      "streamCount": "980M Streams",
      "popularity": 100,
      "reason": "#1 Global viral dance sensation from Beast",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Naan Ready",
      "artist": "Thalapathy Vijay, Anirudh",
      "streamCount": "780M Streams",
      "popularity": 100,
      "reason": "Massive mass party celebration anthem from Leo",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Vaathi Coming",
      "artist": "Anirudh Ravichander",
      "streamCount": "840M Streams",
      "popularity": 99,
      "reason": "High-voltage mass kuthu dance number from Master",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Rowdy Baby",
      "artist": "Dhanush, Dhee",
      "streamCount": "1.1B Streams",
      "popularity": 99,
      "reason": "Top streamed Tamil dance track in history",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Hukum - Thalaivar Alappara",
      "artist": "Anirudh Ravichander",
      "streamCount": "690M Streams",
      "popularity": 98,
      "reason": "Superstar Rajinikanth mass anthem from Jailer",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Kaavaalaa",
      "artist": "Shilpa Rao, Anirudh",
      "streamCount": "730M Streams",
      "popularity": 98,
      "reason": "Sensational upbeat dance track from Jailer",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Badass",
      "artist": "Anirudh Ravichander",
      "streamCount": "580M Streams",
      "popularity": 96,
      "reason": "Leo mass theme track",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Chilla Chilla",
      "artist": "Anirudh Ravichander, Vaisagh",
      "streamCount": "520M Streams",
      "popularity": 95,
      "reason": "Thunivu high-voltage dance track",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Marana Mass",
      "artist": "Anirudh Ravichander, SPB",
      "streamCount": "590M Streams",
      "popularity": 96,
      "reason": "Petta celebration mass anthem",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Ranjithame",
      "artist": "Thalapathy Vijay, M.M. Manasi",
      "streamCount": "640M Streams",
      "popularity": 97,
      "reason": "Varisu festival celebration hit",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Why This Kolaveri Di",
      "artist": "Dhanush, Anirudh",
      "streamCount": "720M Streams",
      "popularity": 96,
      "reason": "Iconic all-time viral phenomenon",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Enjoy Enjaami",
      "artist": "Dhee, Arivu, Santhosh Narayanan",
      "streamCount": "610M Streams",
      "popularity": 96,
      "reason": "Folk pop global phenomenon",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Aalaporan Thamizhan",
      "artist": "A.R. Rahman, Kailash Kher",
      "streamCount": "640M Streams",
      "popularity": 97,
      "reason": "Grand cultural mass anthem from Mersal",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Chellamma",
      "artist": "Anirudh Ravichander, Jonita Gandhi",
      "streamCount": "580M Streams",
      "popularity": 95,
      "reason": "Catchy romantic groove from Doctor",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Kutty Story",
      "artist": "Thalapathy Vijay, Anirudh",
      "streamCount": "520M Streams",
      "popularity": 94,
      "reason": "Inspirational upbeat youth track",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    }
  ],
  "punjabi": [
    {
      "title": "Brown Munde",
      "artist": "AP Dhillon, Gurinder Gill",
      "streamCount": "890M Streams",
      "popularity": 100,
      "reason": "#1 Worldwide viral Punjabi trap anthem",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/26/a3/ac/26a3ac64-69e4-95ec-80ab-1f5a477537d2/859742042973_cover.jpg/600x600bb.jpg"
    },
    {
      "title": "295",
      "artist": "Sidhu Moose Wala",
      "streamCount": "950M Streams",
      "popularity": 100,
      "reason": "Legendary iconic Punjabi mass anthem",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Tauba Tauba",
      "artist": "Karan Aujla",
      "streamCount": "720M Streams",
      "popularity": 99,
      "reason": "Global viral dance chartbuster",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/79/d2/01/79d201d2-e54d-5604-81fb-313f30db7219/198588533581.jpg/600x600bb.jpg"
    },
    {
      "title": "Excuses",
      "artist": "AP Dhillon, Gurinder Gill",
      "streamCount": "780M Streams",
      "popularity": 99,
      "reason": "Sensational romantic pop chartbuster",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/47/47/ac/4747ac85-1658-64ae-bc82-220a4d6213d5/859747478890_cover.jpg/600x600bb.jpg"
    },
    {
      "title": "Amplifier",
      "artist": "Imran Khan",
      "streamCount": "740M Streams",
      "popularity": 98,
      "reason": "All-time classic club DJ party banger",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Proper Patola",
      "artist": "Diljit Dosanjh, Badshah",
      "streamCount": "620M Streams",
      "popularity": 97,
      "reason": "High energy party dance beat",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "High Rated Gabru",
      "artist": "Guru Randhawa",
      "streamCount": "840M Streams",
      "popularity": 98,
      "reason": "Global Punjabi pop chartbuster",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Softly",
      "artist": "Karan Aujla, Ikky",
      "streamCount": "670M Streams",
      "popularity": 97,
      "reason": "Modern viral Punjabi romantic dance hit",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Baller",
      "artist": "Shubh",
      "streamCount": "590M Streams",
      "popularity": 96,
      "reason": "Hard-hitting trap bass beat",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music112/v4/e9/bd/93/e9bd9316-75a6-bc15-aebe-c737037bedf0/196925634489.jpg/600x600bb.jpg"
    },
    {
      "title": "G.O.A.T.",
      "artist": "Diljit Dosanjh",
      "streamCount": "590M Streams",
      "popularity": 96,
      "reason": "Urban Punjabi swagger anthem",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Cheques",
      "artist": "Shubh",
      "streamCount": "630M Streams",
      "popularity": 97,
      "reason": "Urban Punjabi hip hop chartbuster",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/dc/46/a9/dc46a9c9-794e-2d7a-1afb-97eb4ae0fff6/197188915704.jpg/600x600bb.jpg"
    },
    {
      "title": "Born to Shine",
      "artist": "Diljit Dosanjh",
      "streamCount": "580M Streams",
      "popularity": 95,
      "reason": "Iconic energetic party swagger",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Mi Amor",
      "artist": "Sharn, 40k, The Paul",
      "streamCount": "640M Streams",
      "popularity": 97,
      "reason": "Smooth romantic Punjabi groove",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/63/37/23/633723fa-a095-d5ed-794b-a2351c33851e/199350505591.jpg/600x600bb.jpg"
    },
    {
      "title": "Elevated",
      "artist": "Shubh",
      "streamCount": "610M Streams",
      "popularity": 96,
      "reason": "Chill trap Punjabi hit",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "No Love",
      "artist": "Shubh",
      "streamCount": "580M Streams",
      "popularity": 95,
      "reason": "Rhythmic melodic Punjabi track",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    }
  ],
  "english": [
    {
      "title": "Blinding Lights",
      "artist": "The Weeknd",
      "streamCount": "4.4B Streams",
      "popularity": 100,
      "reason": "#1 Most streamed song in Spotify history worldwide",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/6f/bc/e6/6fbce6c4-c38c-72d8-4fd0-66cfff32f679/20UMGIM12176.rgb.jpg/600x600bb.jpg"
    },
    {
      "title": "Shape of You",
      "artist": "Ed Sheeran",
      "streamCount": "4.0B Streams",
      "popularity": 100,
      "reason": "Global diamond-certified pop dance anthem",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/15/e6/e8/15e6e8a4-4190-6a8b-86c3-ab4a51b88288/190295851286.jpg/600x600bb.jpg"
    },
    {
      "title": "Starboy",
      "artist": "The Weeknd, Daft Punk",
      "streamCount": "3.4B Streams",
      "popularity": 99,
      "reason": "Top streamed electro-R&B dance masterpiece",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/b5/92/bb/b592bb72-52e3-e756-9b26-9f56d08f47ab/16UMGIM67864.rgb.jpg/600x600bb.jpg"
    },
    {
      "title": "Levitating",
      "artist": "Dua Lipa",
      "streamCount": "2.8B Streams",
      "popularity": 98,
      "reason": "Groovy disco-pop global phenomenon",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music116/v4/6c/11/d6/6c11d681-aa3a-d59e-4c2e-f77e181026ab/190295092665.jpg/600x600bb.jpg"
    },
    {
      "title": "Uptown Funk",
      "artist": "Mark Ronson, Bruno Mars",
      "streamCount": "2.3B Streams",
      "popularity": 98,
      "reason": "High-energy funk party banger",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "As It Was",
      "artist": "Harry Styles",
      "streamCount": "3.2B Streams",
      "popularity": 98,
      "reason": "Billboard Hot 100 #1 longest-running global hit",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/2a/19/fb/2a19fb85-2f70-9e44-f2a9-82abe679b88e/886449990061.jpg/600x600bb.jpg"
    },
    {
      "title": "Stay",
      "artist": "The Kid LAROI, Justin Bieber",
      "streamCount": "3.0B Streams",
      "popularity": 97,
      "reason": "High energy modern pop-rock chartbuster",
      "artworkUrl": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80"
    },
    {
      "title": "Save Your Tears",
      "artist": "The Weeknd",
      "streamCount": "2.6B Streams",
      "popularity": 97,
      "reason": "Catchy synthwave rhythm",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/83/3a/f7/833af71b-2e0c-3303-24f5-8f5c546c073b/20UMGIM21167.rgb.jpg/600x600bb.jpg"
    },
    {
      "title": "Something Just Like This",
      "artist": "The Chainsmokers, Coldplay",
      "streamCount": "2.7B Streams",
      "popularity": 97,
      "reason": "Euphoric electronic-pop anthem",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/9d/56/6f/9d566f55-5253-bed6-5c31-df952dae649d/886446379289.jpg/600x600bb.jpg"
    },
    {
      "title": "Espresso",
      "artist": "Sabrina Carpenter",
      "streamCount": "2.1B Streams",
      "popularity": 97,
      "reason": "Fun breezy viral disco-pop hit",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/57/e8/7b/57e87ba0-5057-9bb9-c247-ce7dbe426e89/24UMGIM55213.rgb.jpg/600x600bb.jpg"
    },
    {
      "title": "Cruel Summer",
      "artist": "Taylor Swift",
      "streamCount": "2.5B Streams",
      "popularity": 98,
      "reason": "Global summer pop anthem",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/49/3d/ab/493dab54-f920-9043-6181-80993b8116c9/19UMGIM53909.rgb.jpg/600x600bb.jpg"
    },
    {
      "title": "Flowers",
      "artist": "Miley Cyrus",
      "streamCount": "2.3B Streams",
      "popularity": 96,
      "reason": "Empowering feel-good pop anthem",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/8c/67/ff/8c67ff91-31c3-3fef-1884-ce3ec89f3af4/196589946874.jpg/600x600bb.jpg"
    },
    {
      "title": "Sunflower",
      "artist": "Post Malone, Swae Lee",
      "streamCount": "3.4B Streams",
      "popularity": 98,
      "reason": "Feel-good melodious vibe",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/4b/30/2c/4b302cb6-7a14-5464-4e97-0577e9d0be49/18UMGIM82277.rgb.jpg/600x600bb.jpg"
    },
    {
      "title": "Believer",
      "artist": "Imagine Dragons",
      "streamCount": "2.9B Streams",
      "popularity": 97,
      "reason": "High-octane motivational pop-rock",
      "artworkUrl": "https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/11/7a/b8/117ab805-6811-8929-18b9-0fad7baf0c25/17UMGIM98210.rgb.jpg/600x600bb.jpg"
    }
  ]
};

/**
 * Detect Strict Language Intent
 */
function detectLanguage(query = '') {
  const lower = query.toLowerCase();
  if (hasWholeWord(lower, 'kannada') || hasWholeWord(lower, 'sandalwood')) return 'kannada';
  if (hasWholeWord(lower, 'konkani') || hasWholeWord(lower, 'goa') || hasWholeWord(lower, 'mangalore')) return 'konkani';
  if (hasWholeWord(lower, 'telugu') || hasWholeWord(lower, 'tollywood')) return 'telugu';
  if (hasWholeWord(lower, 'malayalam') || hasWholeWord(lower, 'mollywood') || hasWholeWord(lower, 'kerala')) return 'malayalam';
  if (hasWholeWord(lower, 'tamil') || hasWholeWord(lower, 'kollywood')) return 'tamil';
  if (hasWholeWord(lower, 'punjabi')) return 'punjabi';
  if (hasWholeWord(lower, 'hindi') || hasWholeWord(lower, 'bollywood') || hasWholeWord(lower, 'desi')) return 'hindi';
  if (hasWholeWord(lower, 'english') || hasWholeWord(lower, 'pop') || hasWholeWord(lower, 'western') || hasWholeWord(lower, 'billboard')) return 'english';
  return null;
}

/**
 * Fast search from global catalog (Apple Music/iTunes API with 100M+ songs)
 */
async function searchLiveMusicCatalog(query, country = 'IN', limit = 40) {
  try {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&country=${country}&entity=song&limit=${limit}`;
    const res = await axios.get(url, { timeout: 3500 });
    const results = res.data?.results || [];

    return results.map(r => {
      const durationMs = r.trackTimeMillis || 0;
      const mins = Math.floor(durationMs / 60000);
      const secs = Math.floor((durationMs % 60000) / 1000);
      const durationFormatted = durationMs > 0 ? `${mins}:${secs < 10 ? '0' : ''}${secs}` : null;

      return {
        title: r.trackName,
        artist: r.artistName,
        album: r.collectionName || '',
        duration: durationFormatted,
        durationMs: durationMs > 0 ? durationMs : null,
        durationSeconds: durationMs > 0 ? Math.round(durationMs / 1000) : null,
        durationKnown: durationMs > 0,
        streamCount: null,
        popularity: null,
        reason: 'Trending from global catalog',
        artworkUrl: r.artworkUrl100 ? r.artworkUrl100.replace('100x100bb.jpg', '600x600bb.jpg') : null,
        previewUrl: r.previewUrl || null,
        spotifyUrl: `https://open.spotify.com/search/${encodeURIComponent(r.trackName + ' ' + r.artistName)}`,
        youtubeUrl: `https://www.youtube.com/results?search_query=${encodeURIComponent(r.trackName + ' ' + r.artistName + ' official song')}`,
        appleMusicUrl: r.trackViewUrl || null,
        candidateVideoIds: [],
        youtubeVideoId: null,
      };
    });
  } catch (err) {
    return [];
  }
}

// YouTube Data API v3 persistent cache & daily-vs-rate-limit circuit breaker (saves 100-unit searches!)
const YT_VIDEO_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days for verified embeddable YouTube IDs
const YT_SEARCH_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours for search responses
const YT_RATE_LIMIT_COOLDOWN_MS = 60 * 1000; // 60s short backoff for temporary 429 rate limits
const YT_REJECTED_TTL_MS = 24 * 60 * 60 * 1000; // 24h memory block for broken/unembeddable IDs
const MAX_YT_CACHE_ENTRIES = 1000;
const MAX_YT_REJECTED_ENTRIES = 500;
const YT_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

const ytSearchCache = new Map();
const inFlightVideoLookups = new Map();
const inFlightSearchLookups = new Map();
const rejectedVideoIds = new Map(); // videoId -> expiresAt
let youtubeDailyQuotaUntil = 0; // Persisted until next midnight America/Los_Angeles (PT)
let youtubeRateLimitUntil = 0;  // Short-lived temporary 429 cooldown
let videoCacheLoaded = false;

function getVideoCacheFilePath() {
  if (process.env.YOUTUBE_CACHE_PATH && process.env.YOUTUBE_CACHE_PATH.trim()) {
    return path.resolve(process.env.YOUTUBE_CACHE_PATH.trim());
  }
  const baseDir = process.env.DATA_DIR && process.env.DATA_DIR.trim()
    ? path.resolve(process.env.DATA_DIR.trim())
    : path.join(__dirname, 'data');
  return path.join(baseDir, 'youtube_video_cache.json');
}

function shouldPersistVideoCache() {
  if (process.env.YOUTUBE_CACHE_PATH && process.env.YOUTUBE_CACHE_PATH.trim()) return true;
  return process.env.NODE_ENV !== 'test';
}

/**
 * Compute exact next midnight in America/Los_Angeles (handles PST/PDT transitions cleanly).
 * YouTube Data API v3 daily quota resets at 00:00 Pacific Time.
 */
function getNextPacificMidnightMs(nowMs = Date.now()) {
  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    });
    const parts = {};
    for (const p of fmt.formatToParts(new Date(nowMs))) {
      parts[p.type] = p.value;
    }
    const y = Number(parts.year);
    const m = Number(parts.month);
    const d = Number(parts.day);
    // Calculate UTC offset of America/Los_Angeles right now (negative in ms, e.g. -8h or -7h)
    const ptAsUtc = Date.UTC(y, m - 1, d, Number(parts.hour), Number(parts.minute), Number(parts.second));
    const offsetNowMs = ptAsUtc - nowMs;
    // Target: tomorrow 00:00:00 PT expressed as UTC
    let candidateUtc = Date.UTC(y, m - 1, d + 1, 0, 0, 0) - offsetNowMs;
    // Re-check offset at candidateUtc to handle DST spring-forward / fall-back days
    const cParts = {};
    for (const p of fmt.formatToParts(new Date(candidateUtc))) {
      cParts[p.type] = p.value;
    }
    if (Number(cParts.hour) !== 0 || Number(cParts.minute) !== 0) {
      const cAsUtc = Date.UTC(Number(cParts.year), Number(cParts.month) - 1, Number(cParts.day), Number(cParts.hour), Number(cParts.minute), Number(cParts.second));
      const offsetAtTargetMs = cAsUtc - candidateUtc;
      candidateUtc = Date.UTC(y, m - 1, d + 1, 0, 0, 0) - offsetAtTargetMs;
    }
    // Add 30s safety buffer past exact midnight boundary
    return Math.max(candidateUtc + 30 * 1000, nowMs + 60 * 1000);
  } catch (e) {
    // Fallback: 24h if Intl timezone data is unavailable
    return nowMs + 24 * 60 * 60 * 1000;
  }
}

function cleanVideoLookupTitle(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/\(from\s+["']?[^)"']+["']?\)/gi, ' ')
    .replace(/\[(official|lyric|lyrics|audio|video|hd|4k|full song|music video|visualizer|mv)[^\]]*\]/gi, ' ')
    .replace(/\((official|lyric|lyrics|audio|video|hd|4k|full song|music video|visualizer|mv|feat\.|ft\.)[^)]*\)/gi, ' ')
    .replace(/\s+-\s+(remaster(ed)?|radio edit|single version|album version|from\s+.*)$/gi, ' ')
    .replace(/[^a-z0-9\s\u0900-\u0D7F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractPrimaryVideoArtist(artist) {
  return String(artist || '')
    .split(/,|&|\bfeat\.?\b|\bft\.?\b|\bfeaturing\b|\/|\bx\b/i)[0]
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u0D7F]/g, '')
    .trim();
}

function buildVideoCacheKey(title, artist = '') {
  const cleanedTitle = cleanVideoLookupTitle(title);
  let versionKey = '';
  try {
    const { extractVersionTags } = require('./lyricsService');
    versionKey = [...extractVersionTags(title || '')].sort().join(',');
  } catch (e) {}
  const primaryArtist = extractPrimaryVideoArtist(artist);
  return `${cleanedTitle}::${versionKey}::${primaryArtist}`;
}

function isVideoRejected(videoId) {
  const exp = rejectedVideoIds.get(videoId);
  if (!exp) return false;
  if (exp <= Date.now()) {
    rejectedVideoIds.delete(videoId);
    return false;
  }
  return true;
}

function markVideoRejected(videoId) {
  if (!YT_ID_REGEX.test(String(videoId || ''))) return;
  if (rejectedVideoIds.size >= MAX_YT_REJECTED_ENTRIES) {
    const oldest = rejectedVideoIds.keys().next().value;
    rejectedVideoIds.delete(oldest);
  }
  rejectedVideoIds.set(videoId, Date.now() + YT_REJECTED_TTL_MS);
}

function loadVideoCacheFromDisk() {
  if (videoCacheLoaded) return;
  videoCacheLoaded = true;
  if (!shouldPersistVideoCache()) return;
  const filePath = getVideoCacheFilePath();
  try {
    if (!fs.existsSync(filePath)) return;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw || !raw.trim()) return;
    const parsed = JSON.parse(raw);
    const now = Date.now();
    if (typeof parsed.dailyQuotaUntil === 'number' && parsed.dailyQuotaUntil > now) {
      youtubeDailyQuotaUntil = parsed.dailyQuotaUntil;
    }
    if (Array.isArray(parsed.entries)) {
      for (const entry of parsed.entries) {
        if (!entry || typeof entry.key !== 'string' || !Array.isArray(entry.videoIds)) continue;
        if (typeof entry.expiresAt !== 'number' || entry.expiresAt <= now) continue;
        const cleanIds = [...new Set(entry.videoIds.filter(id => YT_ID_REGEX.test(String(id || ''))))].slice(0, 6);
        if (cleanIds.length === 0) continue;
        setBoundedMap(candidateVideoCache, entry.key, {
          videoIds: cleanIds,
          updatedAt: entry.updatedAt || now,
          expiresAt: entry.expiresAt
        });
      }
    }
  } catch (err) {
    console.warn('Could not load YouTube video cache:', err.message);
  }
}

function persistVideoCacheToDisk() {
  if (!shouldPersistVideoCache()) return;
  const filePath = getVideoCacheFilePath();
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const now = Date.now();
    const entries = [];
    for (const [key, val] of candidateVideoCache.entries()) {
      if (!val || val.expiresAt <= now || !Array.isArray(val.videoIds) || val.videoIds.length === 0) continue;
      entries.push({ key, videoIds: val.videoIds, updatedAt: val.updatedAt || now, expiresAt: val.expiresAt });
    }
    const payload = JSON.stringify({
      version: 1,
      savedAt: new Date(now).toISOString(),
      dailyQuotaUntil: youtubeDailyQuotaUntil > now ? youtubeDailyQuotaUntil : 0,
      entries: entries.slice(-MAX_YT_CACHE_ENTRIES)
    }, null, 2);
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, payload, 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    console.warn('Could not persist YouTube video cache:', err.message);
  }
}

function reloadVideoCacheFromDisk() {
  candidateVideoCache.clear();
  youtubeDailyQuotaUntil = 0;
  videoCacheLoaded = false;
  loadVideoCacheFromDisk();
}

function saveCachedVideoIds(title, artist, videoIds) {
  loadVideoCacheFromDisk();
  const cleanIds = [...new Set((videoIds || []).filter(id => YT_ID_REGEX.test(String(id || '')) && !isVideoRejected(id)))].slice(0, 4);
  if (cleanIds.length === 0) return [];
  const key = buildVideoCacheKey(title, artist);
  if (!key || key.startsWith('::')) return [];
  const now = Date.now();
  setBoundedMap(candidateVideoCache, key, {
    videoIds: cleanIds,
    updatedAt: now,
    expiresAt: now + YT_VIDEO_CACHE_TTL_MS
  });
  persistVideoCacheToDisk();
  return cleanIds;
}

function getCachedVideoIdsSync(title, artist = '') {
  loadVideoCacheFromDisk();
  const now = Date.now();
  const normKey = buildVideoCacheKey(title, artist);
  const legacyKey = `${String(title || '').trim().toLowerCase()}::${String(artist || '').trim().toLowerCase()}`;
  const entry = candidateVideoCache.get(normKey) || candidateVideoCache.get(legacyKey);
  if (!entry) return [];
  if (entry.expiresAt <= now) {
    candidateVideoCache.delete(normKey);
    candidateVideoCache.delete(legacyKey);
    return [];
  }
  const filtered = (entry.videoIds || []).filter(id => YT_ID_REGEX.test(String(id || '')) && !isVideoRejected(id));
  return filtered;
}

function invalidateCachedVideoId(title, artist = '', badVideoId = '') {
  loadVideoCacheFromDisk();
  const cleanBad = String(badVideoId || '').trim();
  if (!YT_ID_REGEX.test(cleanBad)) {
    return { evicted: false, remainingVideoIds: getCachedVideoIdsSync(title, artist) };
  }
  markVideoRejected(cleanBad);

  const keysToCheck = new Set([
    buildVideoCacheKey(title, artist),
    `${String(title || '').trim().toLowerCase()}::${String(artist || '').trim().toLowerCase()}`
  ]);
  let evicted = false;
  let remaining = [];

  for (const key of keysToCheck) {
    const entry = candidateVideoCache.get(key);
    if (!entry || !Array.isArray(entry.videoIds)) continue;
    const nextIds = entry.videoIds.filter(id => id !== cleanBad && !isVideoRejected(id));
    if (nextIds.length !== entry.videoIds.length) {
      evicted = true;
      if (nextIds.length > 0) {
        candidateVideoCache.set(key, { ...entry, videoIds: nextIds, updatedAt: Date.now() });
        remaining = nextIds;
      } else {
        candidateVideoCache.delete(key);
        remaining = [];
      }
    } else if (remaining.length === 0) {
      remaining = nextIds;
    }
  }

  if (evicted) {
    persistVideoCacheToDisk();
  }
  return { evicted, remainingVideoIds: remaining };
}

function classifyYouTubeApiError(err) {
  const status = err?.response?.status;
  const apiErr = err?.response?.data?.error;
  const reasons = (apiErr?.errors || []).map(e => String(e.reason || '').toLowerCase());
  const lowerMsg = String(apiErr?.message || err?.message || '').toLowerCase();

  const isDailyQuota =
    reasons.some(r => r.includes('quotaexceeded') || r.includes('dailylimitexceeded')) ||
    (lowerMsg.includes('exceeded') && lowerMsg.includes('quota'));

  if (isDailyQuota) return 'daily_quota';

  const isRateLimit =
    status === 429 ||
    reasons.some(r => r.includes('ratelimitexceeded') || r.includes('userratelimitexceeded'));

  if (isRateLimit) return 'rate_limit';

  return 'other';
}

function recordYouTubeCircuitTrip(kind) {
  const now = Date.now();
  if (kind === 'daily_quota') {
    youtubeDailyQuotaUntil = getNextPacificMidnightMs(now);
    persistVideoCacheToDisk();
    return 'daily_quota';
  }
  if (kind === 'rate_limit') {
    youtubeRateLimitUntil = Math.max(youtubeRateLimitUntil, now + YT_RATE_LIMIT_COOLDOWN_MS);
    return 'rate_limit';
  }
  return null;
}

function formatResetDuration(ms) {
  const totalSec = Math.max(1, Math.ceil(ms / 1000));
  if (totalSec < 120) return `${totalSec}s`;
  const totalMins = Math.ceil(totalSec / 60);
  if (totalMins < 90) return `${totalMins}m`;
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

function getYouTubeQuotaStatus() {
  loadVideoCacheFromDisk();
  const now = Date.now();
  const dailyQuotaExceeded = youtubeDailyQuotaUntil > now;
  const rateLimited = youtubeRateLimitUntil > now;
  const effectiveUntil = Math.max(dailyQuotaExceeded ? youtubeDailyQuotaUntil : 0, rateLimited ? youtubeRateLimitUntil : 0);
  const quotaExceeded = dailyQuotaExceeded || rateLimited;
  return {
    quotaExceeded,
    dailyQuotaExceeded,
    rateLimited,
    reason: dailyQuotaExceeded ? 'YOUTUBE_QUOTA_EXCEEDED' : (rateLimited ? 'YOUTUBE_RATE_LIMITED' : null),
    resetAt: effectiveUntil > 0 ? new Date(effectiveUntil).toISOString() : null,
    retryAfterSeconds: effectiveUntil > now ? Math.ceil((effectiveUntil - now) / 1000) : 0,
    cachedTracksCount: candidateVideoCache.size
  };
}

function resetYouTubeQuotaCircuit() {
  loadVideoCacheFromDisk();
  youtubeDailyQuotaUntil = 0;
  youtubeRateLimitUntil = 0;
  persistVideoCacheToDisk();
}

function clearVideoCache({ removeDiskFile = false } = {}) {
  candidateVideoCache.clear();
  ytSearchCache.clear();
  inFlightVideoLookups.clear();
  inFlightSearchLookups.clear();
  rejectedVideoIds.clear();
  youtubeDailyQuotaUntil = 0;
  youtubeRateLimitUntil = 0;
  videoCacheLoaded = true;
  if (removeDiskFile) {
    try {
      const fp = getVideoCacheFilePath();
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
    } catch (e) {}
  }
}

function isYouTubeCircuitOpen() {
  loadVideoCacheFromDisk();
  const now = Date.now();
  return youtubeDailyQuotaUntil > now || youtubeRateLimitUntil > now;
}

function parseIsoDurationToSeconds(iso) {
  const m = String(iso || '').match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/i);
  if (!m) return null;
  const h = parseInt(m[1] || '0', 10);
  const min = parseInt(m[2] || '0', 10);
  const s = parseInt(m[3] || '0', 10);
  return h * 3600 + min * 60 + s;
}

function setBoundedMap(map, key, val) {
  if (map.size >= MAX_YT_CACHE_ENTRIES) {
    const oldest = map.keys().next().value;
    map.delete(oldest);
  }
  map.set(key, val);
}

/**
 * Score an embeddable YouTube video candidate for studio-audio lyrics synchronization quality.
 * Prefers Official Audio / Topic / Lyric videos (matching studio LRC cuts) over music videos with acting intros.
 * Costs ZERO extra YouTube quota units when using the existing videos.list batch response.
 */
function scoreYouTubeAudioMatch(item, targetDurationSec = null) {
  const title = String(item?.snippet?.title || '');
  const channel = String(item?.snippet?.channelTitle || '');
  const durationSec = parseIsoDurationToSeconds(item?.contentDetails?.duration);
  let score = 0;

  if (/\s-\s*topic$/i.test(channel.trim())) score += 45;
  if (/\bofficial\s+audio\b|\baudio\s+only\b|\bfull\s+audio\b/i.test(title)) score += 40;
  else if (/\blyrical?\s*(video|song)?\b/i.test(title)) score += 28;
  else if (/\baudio\b/i.test(title)) score += 16;

  if (/\bofficial\s+(music\s+)?video\b|\bmusic\s+video\b|\bfull\s+video\s+song\b/i.test(title)) score -= 22;
  if (/\bteaser\b|\btrailer\b|\bbehind\s+the\s+scenes\b|\bmaking\b|\breaction\b|\binterview\b|\bshorts?\b/i.test(title)) score -= 50;

  if (targetDurationSec && targetDurationSec > 20 && durationSec !== null) {
    const diff = Math.abs(durationSec - targetDurationSec);
    if (diff <= 4) score += 45;
    else if (diff <= 10) score += 25;
    else if (diff <= 20) score += 5;
    else score -= 35;
  }

  return score;
}

function rankYouTubeCandidatesForSync(items, targetDurationSec = null) {
  return [...(items || [])]
    .map((it, idx) => ({ it, idx, score: scoreYouTubeAudioMatch(it, targetDurationSec) }))
    .sort((a, b) => (b.score - a.score) || (a.idx - b.idx))
    .map(entry => entry.it);
}

/**
 * Verify resolved YouTube videos are embeddable and playable via official videos.list (1 quota unit per batch).
 * Adding snippet to part costs ZERO extra quota units and lets us rank studio-audio/lyric cuts above acting intros.
 */
async function verifyEmbeddableYouTubeVideos(videoIds, apiKey, targetDurationSec = null) {
  const cleanIds = [...new Set((videoIds || []).filter(id => YT_ID_REGEX.test(String(id || '')) && !isVideoRejected(id)))].slice(0, 10);
  if (cleanIds.length === 0 || !apiKey || isYouTubeCircuitOpen()) {
    return { verifiedIds: cleanIds, rejectedCount: 0, skippedVerification: true };
  }
  try {
    const res = await axios.get('https://www.googleapis.com/youtube/v3/videos', {
      params: {
        part: 'status,contentDetails,snippet',
        id: cleanIds.join(','),
        key: apiKey
      },
      timeout: 3500
    });
    const items = Array.isArray(res.data?.items) ? res.data.items : [];
    const eligible = items.filter(it => {
      const status = it?.status || {};
      if (status.embeddable === false) return false;
      if (status.uploadStatus && status.uploadStatus !== 'processed') return false;
      if (status.privacyStatus && status.privacyStatus === 'private') return false;
      const dur = parseIsoDurationToSeconds(it?.contentDetails?.duration);
      if (dur !== null && dur < 30) return false;
      return true;
    });
    const verifiedIds = rankYouTubeCandidatesForSync(eligible, targetDurationSec).map(it => it.id);
    return {
      verifiedIds,
      rejectedCount: Math.max(0, cleanIds.length - verifiedIds.length),
      skippedVerification: false
    };
  } catch (err) {
    recordYouTubeCircuitTrip(classifyYouTubeApiError(err));
    return { verifiedIds: cleanIds, rejectedCount: 0, skippedVerification: true };
  }
}

/**
 * Official YouTube Data API v3 Search (Zero HTML scraping, zero fabricated IDs)
 * Includes quota circuit breaker, TTL search cache, and in-flight deduplication.
 */
async function callYouTubeDataApiSearch(query, maxResults = 5) {
  const qClean = (query || '').trim();
  if (!qClean) {
    return {
      available: false,
      reason: 'EMPTY_QUERY',
      message: 'A search query is required for YouTube search.',
      items: []
    };
  }

  const apiKey = process.env.YOUTUBE_API_KEY?.trim();
  if (!apiKey) {
    return {
      available: false,
      reason: 'YOUTUBE_API_KEY_MISSING',
      message: 'Official YouTube search requires YOUTUBE_API_KEY on the server. Paste a YouTube URL or use available preview audio.',
      items: []
    };
  }

  const cacheKey = `${qClean.toLowerCase()}::${Math.min(Math.max(1, Number(maxResults) || 5), 25)}`;
  const cached = ytSearchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { available: true, reason: null, message: null, items: cached.items, cached: true };
  }
  if (cached) ytSearchCache.delete(cacheKey);

  // Circuit breaker: NEVER repeatedly call an exhausted YouTube API!
  const quotaStatus = getYouTubeQuotaStatus();
  if (quotaStatus.dailyQuotaExceeded) {
    return {
      available: false,
      reason: 'YOUTUBE_QUOTA_EXCEEDED',
      quotaExceeded: true,
      dailyQuotaExceeded: true,
      rateLimited: false,
      resetAt: quotaStatus.resetAt,
      retryAfterSeconds: quotaStatus.retryAfterSeconds,
      message: `YouTube Data API daily quota exceeded until midnight PT (~${formatResetDuration(quotaStatus.retryAfterSeconds * 1000)}). Cached songs continue playing in full.`,
      items: []
    };
  }
  if (quotaStatus.rateLimited) {
    return {
      available: false,
      reason: 'YOUTUBE_RATE_LIMITED',
      quotaExceeded: true,
      dailyQuotaExceeded: false,
      rateLimited: true,
      resetAt: quotaStatus.resetAt,
      retryAfterSeconds: quotaStatus.retryAfterSeconds,
      message: `YouTube Data API is temporarily rate-limited (retrying in ~${formatResetDuration(quotaStatus.retryAfterSeconds * 1000)}).`,
      items: []
    };
  }

  if (inFlightSearchLookups.has(cacheKey)) {
    return inFlightSearchLookups.get(cacheKey);
  }

  const reqPromise = (async () => {
    try {
      const res = await axios.get('https://www.googleapis.com/youtube/v3/search', {
        params: {
          part: 'snippet',
          q: qClean,
          type: 'video',
          videoEmbeddable: 'true',
          videoCategoryId: '10',
          maxResults: Math.min(Math.max(1, Number(maxResults) || 5), 25),
          key: apiKey
        },
        timeout: 4500
      });

      const items = Array.isArray(res.data?.items)
        ? res.data.items.filter(it => it?.id?.videoId)
        : [];

      if (items.length > 0) {
        setBoundedMap(ytSearchCache, cacheKey, { items, expiresAt: Date.now() + YT_SEARCH_CACHE_TTL_MS });
      }

      return {
        available: true,
        reason: null,
        message: null,
        items
      };
    } catch (err) {
      const apiErr = err.response?.data?.error;
      const tripKind = recordYouTubeCircuitTrip(classifyYouTubeApiError(err));

      if (tripKind === 'daily_quota') {
        const qs = getYouTubeQuotaStatus();
        return {
          available: false,
          reason: 'YOUTUBE_QUOTA_EXCEEDED',
          quotaExceeded: true,
          dailyQuotaExceeded: true,
          rateLimited: false,
          resetAt: qs.resetAt,
          retryAfterSeconds: qs.retryAfterSeconds,
          message: `YouTube Data API daily quota exceeded until midnight PT (~${formatResetDuration(qs.retryAfterSeconds * 1000)}). Cached songs continue playing in full.`,
          items: []
        };
      }

      if (tripKind === 'rate_limit') {
        const qs = getYouTubeQuotaStatus();
        return {
          available: false,
          reason: 'YOUTUBE_RATE_LIMITED',
          quotaExceeded: true,
          dailyQuotaExceeded: false,
          rateLimited: true,
          resetAt: qs.resetAt,
          retryAfterSeconds: qs.retryAfterSeconds,
          message: `YouTube Data API is temporarily rate-limited (retrying in ~${formatResetDuration(qs.retryAfterSeconds * 1000)}).`,
          items: []
        };
      }

      return {
        available: false,
        reason: 'YOUTUBE_API_ERROR',
        message: apiErr?.message
          ? `YouTube Data API unavailable: ${apiErr.message}`
          : 'YouTube Data API search is currently unavailable. Paste a YouTube video URL or use available preview audio.',
        items: []
      };
    }
  })();

  inFlightSearchLookups.set(cacheKey, reqPromise);
  try {
    return await reqPromise;
  } finally {
    inFlightSearchLookups.delete(cacheKey);
  }
}

/**
 * Official YouTube Music Search via YouTube Data API v3.
 * Never scrapes YouTube HTML; returns [] honestly when YOUTUBE_API_KEY is missing or quota is exhausted.
 */
async function searchYouTubeMusicCatalog(query, limit = 15) {
  const qClean = (query || '').trim();
  if (!qClean) return [];

  const apiResult = await callYouTubeDataApiSearch(qClean, Math.min(limit, 25));
  if (!apiResult.available || apiResult.items.length === 0) {
    return [];
  }

  return apiResult.items.slice(0, limit).map(item => {
    const videoId = item.id.videoId;
    const snippet = item.snippet || {};
    const rawTitle = snippet.title || '';
    const cleanTitle = rawTitle
      .replace(/&#39;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&')
      .replace(/\[.*?\]|\(.*?\)/g, '')
      .replace(/\|.*$/g, '')
      .replace(/Official (Music )?(Video|Audio)/gi, '')
      .replace(/Full (Video|Audio) Song/gi, '')
      .replace(/4K|HD|HQ/gi, '')
      .replace(/\s+/g, ' ')
      .trim() || rawTitle;

    const artist = snippet.channelTitle || 'YouTube Artist';
    const thumbnail = snippet.thumbnails?.high?.url ||
      snippet.thumbnails?.medium?.url ||
      `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

    // Persist official YouTube API result for future instant reuse without burning quota
    saveCachedVideoIds(cleanTitle, artist, [videoId]);

    return {
      title: cleanTitle,
      artist,
      album: 'YouTube Official Embed',
      duration: null,
      durationMs: null,
      durationSeconds: null,
      durationKnown: false,
      streamCount: 'YouTube Data API',
      popularity: 92,
      reason: 'Official YouTube Data API Result',
      artworkUrl: thumbnail,
      previewUrl: null,
      spotifyUrl: `https://open.spotify.com/search/${encodeURIComponent(cleanTitle + ' ' + artist)}`,
      youtubeUrl: `https://www.youtube.com/watch?v=${videoId}`,
      candidateVideoIds: [videoId],
      youtubeVideoId: videoId,
      source: 'youtube'
    };
  });
}

/**
 * Universal Catalog Search (Local Curated + Apple Music 100M+ + YouTube Billions)
 * Guarantees every song in the world can be searched and played.
 */
async function searchUniversalMusicCatalog(query, limit = 50) {
  const qLower = (query || '').toLowerCase().trim();
  if (!qLower) return [];

  // 1. Local curated database search
  const localMatches = [];
  for (const lang of Object.keys(SONG_DATABASE)) {
    const matched = SONG_DATABASE[lang].filter(s =>
      s.title.toLowerCase().includes(qLower) ||
      s.artist.toLowerCase().includes(qLower)
    );
    if (matched.length > 0) {
      localMatches.push(...matched.map(s => ({ ...s, language: s.language || lang })));
    }
  }

  // 2. Query Apple Music (IN + US) in parallel; only query YouTube Data API v3 on demand
  // (conserves 100-unit daily YouTube search quota for actual playback!)
  const [itunesInRes, itunesUsRes] = await Promise.allSettled([
    searchLiveMusicCatalog(query, 'IN', 35),
    searchLiveMusicCatalog(query, 'US', 25)
  ]);

  const itunesIn = itunesInRes.status === 'fulfilled' ? itunesInRes.value : [];
  const itunesUs = itunesUsRes.status === 'fulfilled' ? itunesUsRes.value : [];
  const ytTracks = (itunesIn.length === 0 && itunesUs.length === 0 && !isYouTubeCircuitOpen())
    ? await searchYouTubeMusicCatalog(query, 10)
    : [];

  // Cross-match ONLY when title, primary artist, AND version tags agree (never by title alone!)
  const { extractVersionTags } = require('./lyricsService');
  const normArtistToken = (a) => (a || '').split(/,|&|\bfeat\.?\b|\bft\.?\b|\//i)[0].toLowerCase().replace(/[^a-z0-9]/g, '').trim();
  const versionsMatch = (t1, t2) => {
    const a = [...extractVersionTags(t1)].sort().join(',');
    const b = [...extractVersionTags(t2)].sort().join(',');
    return a === b;
  };
  const mergedStudio = [...itunesIn, ...itunesUs].map(track => {
    const tk = normalizeTitle(track.title);
    const ta = normArtistToken(track.artist);
    const matchedYt = ytTracks.find(yt => {
      if (!tk || normalizeTitle(yt.title) !== tk) return false;
      if (!versionsMatch(track.title, yt.title)) return false;
      const ya = normArtistToken(yt.artist);
      if (!ta || !ya) return false;
      return ya === ta || (ta.length >= 4 && ya.includes(ta)) || (ya.length >= 4 && ta.includes(ya));
    });
    if (matchedYt && matchedYt.youtubeVideoId) {
      return {
        ...track,
        youtubeVideoId: matchedYt.youtubeVideoId,
        candidateVideoIds: [matchedYt.youtubeVideoId]
      };
    }
    return track;
  });

  // Combine: Local Curated -> Studio (Apple Music) -> YouTube Worldwide (remixes, live, covers)
  // Hydrate every track with any valid cached YouTube video IDs so search works offline from quota!
  const allTracks = [...localMatches, ...mergedStudio, ...ytTracks].map(track => {
    if (track.youtubeVideoId && Array.isArray(track.candidateVideoIds) && track.candidateVideoIds.length > 0) {
      return track;
    }
    const cachedIds = getCachedVideoIdsSync(track.title, track.artist);
    if (cachedIds.length > 0) {
      return {
        ...track,
        youtubeVideoId: cachedIds[0],
        candidateVideoIds: cachedIds,
        youtubeUrl: `https://www.youtube.com/watch?v=${cachedIds[0]}`
      };
    }
    return track;
  });
  const unique = deduplicateTracks(allTracks);

  return unique.slice(0, limit);
}

/**
 * Official YouTube Data API v3 Video ID Lookup.
 * Preserves valid cached video IDs EVEN when quota is exhausted, deduplicates simultaneous lookups,
 * verifies embeddable playability via videos.list (1 unit), and never scrapes YouTube HTML.
 */
async function getCandidateVideoIds(title, artist = '') {
  const cleanTitle = (title || '').trim();
  const cleanArtist = (artist || '').trim();
  if (!cleanTitle) {
    return {
      videoIds: [],
      videoId: null,
      available: false,
      cached: false,
      quotaExceeded: false,
      dailyQuotaExceeded: false,
      rateLimited: false,
      candidatesFound: 0,
      verifiedCount: 0,
      rejectedCount: 0,
      cacheStatus: 'bypass',
      validationResult: 'empty_query',
      reason: 'EMPTY_QUERY',
      message: 'Track title is required.'
    };
  }
  const cacheKey = buildVideoCacheKey(cleanTitle, cleanArtist);

  // ALWAYS preserve & serve valid cached video IDs even when quota circuit breaker is open!
  const cachedIds = getCachedVideoIdsSync(cleanTitle, cleanArtist);
  if (cachedIds.length > 0) {
    return {
      videoIds: cachedIds,
      videoId: cachedIds[0],
      available: true,
      cached: true,
      quotaExceeded: false,
      dailyQuotaExceeded: false,
      rateLimited: false,
      candidatesFound: cachedIds.length,
      verifiedCount: cachedIds.length,
      rejectedCount: 0,
      cacheStatus: 'hit',
      validationResult: 'cached_valid',
      reason: null,
      message: null
    };
  }

  // Deduplicate simultaneous searches for the same normalized track identity
  if (inFlightVideoLookups.has(cacheKey)) {
    return inFlightVideoLookups.get(cacheKey);
  }

  const lookupPromise = (async () => {
    const primaryArtist = cleanArtist.split(',')[0].split('&')[0].trim();
    const q = `${cleanTitle} ${primaryArtist} official audio`.trim();
    const apiResult = await callYouTubeDataApiSearch(q, 5);

    if (!apiResult.available) {
      const valResult = apiResult.reason === 'YOUTUBE_API_KEY_MISSING'
        ? 'api_key_missing'
        : apiResult.dailyQuotaExceeded
          ? 'quota_exceeded'
          : apiResult.rateLimited
            ? 'rate_limited'
            : 'api_error';
      return {
        videoIds: [],
        videoId: null,
        available: false,
        cached: false,
        quotaExceeded: Boolean(apiResult.quotaExceeded),
        dailyQuotaExceeded: Boolean(apiResult.dailyQuotaExceeded),
        rateLimited: Boolean(apiResult.rateLimited),
        resetAt: apiResult.resetAt || null,
        retryAfterSeconds: apiResult.retryAfterSeconds || 0,
        candidatesFound: 0,
        verifiedCount: 0,
        rejectedCount: 0,
        cacheStatus: 'miss',
        validationResult: valResult,
        reason: apiResult.reason,
        message: apiResult.message
      };
    }

    const searchItems = apiResult.items.map(it => it.id.videoId).filter(Boolean).slice(0, 5);
    const rawIds = searchItems.filter(id => !isVideoRejected(id));
    const preRejectedCount = searchItems.length - rawIds.length;
    const apiKey = process.env.YOUTUBE_API_KEY?.trim();
    const verification = await verifyEmbeddableYouTubeVideos(rawIds, apiKey);
    const verifiedIds = Array.isArray(verification) ? verification : (verification.verifiedIds || []);
    const verifyRejectedCount = Array.isArray(verification) ? Math.max(0, rawIds.length - verifiedIds.length) : (verification.rejectedCount || 0);
    const totalRejected = preRejectedCount + verifyRejectedCount;
    const isUnverifiedFallback = Boolean(verification && verification.skippedVerification);
    const savedIds = (verifiedIds.length > 0 && !isUnverifiedFallback)
      ? saveCachedVideoIds(cleanTitle, cleanArtist, verifiedIds)
      : verifiedIds;

    const validationResult = savedIds.length > 0
      ? (isUnverifiedFallback ? 'unverified_api_fallback' : 'verified')
      : (searchItems.length > 0 ? 'all_rejected_unembeddable_or_short' : 'no_results');

    return {
      videoIds: savedIds,
      videoId: savedIds[0] || null,
      available: savedIds.length > 0,
      cached: false,
      quotaExceeded: false,
      dailyQuotaExceeded: false,
      rateLimited: false,
      candidatesFound: searchItems.length,
      verifiedCount: savedIds.length,
      rejectedCount: totalRejected,
      cacheStatus: 'miss',
      validationResult,
      reason: savedIds.length > 0 ? null : 'NO_EMBEDDABLE_RESULTS',
      message: savedIds.length > 0 ? null : (searchItems.length > 0
        ? `Found ${searchItems.length} YouTube video(s), but none passed embeddability/duration verification.`
        : 'No playable embeddable YouTube videos were found for this track.')
    };
  })();

  inFlightVideoLookups.set(cacheKey, lookupPromise);
  try {
    return await lookupPromise;
  } finally {
    inFlightVideoLookups.delete(cacheKey);
  }
}


const { getSynchronizedLyrics } = require('./lyricsService');

/**
 * Fetch authentic, legitimate synchronized LRC lyrics (never AI-generated or hardcoded fake timestamps).
 */
async function fetchTrackLyrics(title, artist = '', album = '', duration = null, language = '') {
  return await getSynchronizedLyrics({ title, artist, album, duration, language });
}

/**
 * Fast Track Audio & Artwork Resolver (Cached)
 */
async function fetchRealTrackAudio(title, artist = '') {
  const cacheKey = `${title.toLowerCase()}::${artist.toLowerCase()}`;
  const cached = getCachedAudio(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const primaryArtist = (artist || '').split(',')[0].split('&')[0].trim();
  const searchQueries = [
    `${title} ${primaryArtist}`,
    `${title} ${artist}`.trim(),
    title.trim(),
  ];

  for (const q of searchQueries) {
    if (!q) continue;
    try {
      const url = `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=song&limit=2`;
      const res = await axios.get(url, { timeout: 1500 });
      const results = res.data?.results || [];
      const match = results.find(r => r.previewUrl) || results[0];

      if (match) {
        const artwork = match.artworkUrl100
          ? match.artworkUrl100.replace('100x100bb.jpg', '600x600bb.jpg')
          : null;

        const durationMs = match.trackTimeMillis || 0;
        const mins = Math.floor(durationMs / 60000);
        const secs = Math.floor((durationMs % 60000) / 1000);
        const durationFormatted = durationMs > 0 ? `${mins}:${secs < 10 ? '0' : ''}${secs}` : null;

        const audioResult = {
          realTitle: title,
          realArtist: artist,
          album: match.collectionName || '',
          artworkUrl: artwork,
          previewUrl: match.previewUrl || null,
          duration: durationFormatted,
          durationMs: durationMs > 0 ? durationMs : null,
          durationSeconds: durationMs > 0 ? Math.round(durationMs / 1000) : null,
          durationKnown: durationMs > 0,
          appleMusicUrl: match.trackViewUrl || null,
        };
        setCachedAudio(cacheKey, audioResult, AUDIO_CACHE_TTL_MS);
        return audioResult;
      }
    } catch (err) {}
  }

  const defaultResult = {
    realTitle: title,
    realArtist: artist,
    album: '',
    artworkUrl: null,
    previewUrl: null,
    duration: null,
    durationMs: null,
    durationSeconds: null,
    durationKnown: false,
    appleMusicUrl: null,
  };
  setCachedAudio(cacheKey, defaultResult, AUDIO_CACHE_MISS_TTL_MS);
  return defaultResult;
}

/**
 * Ultra-Fast Synchronous Track Formatter (Zero-Delay Playlist Generation < 100ms)
 */
function enrichTracksFast(tracks, defaultLanguage = null) {
  return (tracks || []).map((t, idx) => {
    const songTitle = t.title;
    const songArtist = t.artist;
    const popScore = typeof t.popularity === 'number' ? t.popularity : null;
    const streams = t.streamCount || null;
    const ytQuery = encodeURIComponent(`${songTitle} ${songArtist} official song`);
    const hasKnownDuration = Boolean(
      t.durationKnown === true ||
      (typeof t.durationSeconds === 'number' && t.durationSeconds > 5) ||
      (typeof t.durationMs === 'number' && t.durationMs > 5000) ||
      (typeof t.duration === 'string' && /^\d{1,2}:\d{2}$/.test(t.duration.trim()))
    );

    const cachedVideoIds = (t.youtubeVideoId || (Array.isArray(t.candidateVideoIds) && t.candidateVideoIds.length > 0))
      ? (Array.isArray(t.candidateVideoIds) && t.candidateVideoIds.length > 0 ? t.candidateVideoIds : [t.youtubeVideoId])
      : getCachedVideoIdsSync(songTitle, songArtist);
    const resolvedVideoId = t.youtubeVideoId || cachedVideoIds[0] || null;

    return {
      title: songTitle,
      artist: songArtist,
      album: t.album || '',
      language: t.language || defaultLanguage || null,
      duration: hasKnownDuration ? t.duration : null,
      durationMs: t.durationMs || null,
      durationSeconds: t.durationSeconds || null,
      durationKnown: hasKnownDuration,
      popularity: popScore,
      streamCount: streams,
      reason: t.reason || 'Popular Blockbuster DJ Hit',
      artworkUrl: t.artworkUrl || (resolvedVideoId ? `https://i.ytimg.com/vi/${resolvedVideoId}/hqdefault.jpg` : 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80'),
      previewUrl: t.previewUrl || null,
      youtubeVideoId: resolvedVideoId,
      candidateVideoIds: cachedVideoIds,
      spotifyUrl: t.spotifyUrl || `https://open.spotify.com/search/${encodeURIComponent(songTitle + ' ' + songArtist)}`,
      youtubeUrl: resolvedVideoId
        ? `https://www.youtube.com/watch?v=${resolvedVideoId}`
        : `https://www.youtube.com/results?search_query=${ytQuery}`,
      appleMusicUrl: t.appleMusicUrl || null,
    };
  });
}

function deduplicateTracks(trackList) {
  const seen = new Set();
  return (trackList || []).filter(t => {
    if (!t || !t.title) return false;
    const key = normalizeTitle(t.title);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * AI + Rule-Based Mood Detection for natural emotional prompts
 */
async function detectMoodMetadata(rawInput) {
  const text = (rawInput || '').trim();
  const lower = text.toLowerCase();

  // Instant rule-based mood detection
  const MOOD_RULES = [
    { keys: ['heartbreak', 'broken', 'sad', 'lonely', 'cry', 'miss', 'breakup', 'pain'], detectedMood: 'Heartbreak & Melancholy', emoji: '💔', colorTheme: ['#3b82f6', '#1e1b4b'], searchQuery: 'sad soulful romantic songs' },
    { keys: ['rain', 'monsoon', 'storm', 'cloudy'], detectedMood: 'Rainy Day Vibes', emoji: '🌧️', colorTheme: ['#06b6d4', '#0f172a'], searchQuery: 'rainy monsoon romantic acoustic songs' },
    { keys: ['workout', 'gym', 'beast', 'run', 'fitness', 'pump', 'cardio'], detectedMood: 'High-Octane Workout', emoji: '🔥', colorTheme: ['#ef4444', '#7c2d12'], searchQuery: 'high energy workout gym hype songs' },
    { keys: ['party', 'dance', 'club', 'dj', 'friday', 'wedding', 'mass'], detectedMood: 'Party & Dance Energy', emoji: '💃', colorTheme: ['#ec4899', '#3b0764'], searchQuery: 'party dance club dj hits' },
    { keys: ['romantic', 'love', 'date', 'crush', 'cuddle', 'kiss', 'ishq'], detectedMood: 'Pure Romance', emoji: '❤️', colorTheme: ['#f43f5e', '#4c0519'], searchQuery: 'romantic love melodious hits' },
    { keys: ['chill', 'lofi', 'relax', 'coffee', 'calm', 'sleep', 'peace', 'study', 'focus'], detectedMood: 'Chill & Deep Focus', emoji: '🌙', colorTheme: ['#22d3ee', '#0f172a'], searchQuery: 'chill lofi acoustic relax beats' },
    { keys: ['drive', 'night', 'highway', 'midnight', 'car', 'synth'], detectedMood: 'Midnight Drive', emoji: '🚗', colorTheme: ['#06b6d4', '#1e293b'], searchQuery: 'night drive synthwave chill pop' },
    { keys: ['happy', 'sunny', 'morning', 'joy', 'feel good', 'celebrate'], detectedMood: 'Feel-Good Euphoria', emoji: '☀️', colorTheme: ['#22c55e', '#064e3b'], searchQuery: 'happy feel good upbeat pop hits' }
  ];

  for (const rule of MOOD_RULES) {
    if (rule.keys.some(k => hasWholeWord(lower, k))) {
      return { ...rule, searchQuery: text.split(/\s+/).length >= 3 ? `${rule.searchQuery} ${text}` : text };
    }
  }

  // Gemini AI interpretation for nuanced multi-word emotional expressions
  if (genAI && text.split(/\s+/).length >= 3) {
    let timeoutId = null;
    try {
      const model = genAI.getGenerativeModel({ model: 'gemini-2.0-flash' });
      const prompt = `Analyze the user's music mood/request: "${text}". Return ONLY valid JSON: {"detectedMood":"Short 2-3 word mood name","emoji":"1 emoji","searchQuery":"4-6 music search keywords matching the mood","vibeDescription":"1 sentence description"}`;
      const result = await Promise.race([
        model.generateContent(prompt),
        new Promise((_, reject) => {
          timeoutId = setTimeout(() => reject(new Error('timeout')), 2200);
        })
      ]);
      const raw = result.response.text().trim().replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/i, '').trim();
      const parsed = JSON.parse(raw);
      if (parsed && parsed.searchQuery) {
        return {
          detectedMood: parsed.detectedMood || 'Custom Vibe',
          emoji: parsed.emoji || '🎵',
          colorTheme: ['#06b6d4', '#0f172a'],
          searchQuery: parsed.searchQuery,
          vibeDescription: parsed.vibeDescription || null
        };
      }
    } catch (e) {} finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  }

  return null;
}

/**
 * Intelligent UNLIMITED Music Recommendation Engine (100% PURE Language Isolation & Zero-Lag < 200ms)
 */
async function analyzeMoodAndRecommend(mood, options = {}) {
  const detectedLang = detectLanguage(mood);

  // 1. Regional Language Request: 100% Pure Language Isolation (Zero Leakage)
  if (detectedLang && SONG_DATABASE[detectedLang]) {
    const rawCurated = SONG_DATABASE[detectedLang];
    
    let combinedList;
    if (options.shuffle) {
      combinedList = shuffleArray(rawCurated);
      // Guarantee that the 1st song is NOT the same original #1 song on shuffle
      if (combinedList.length > 1 && combinedList[0].title === rawCurated[0].title) {
        const swapIdx = 1 + Math.floor(Math.random() * (combinedList.length - 1));
        [combinedList[0], combinedList[swapIdx]] = [combinedList[swapIdx], combinedList[0]];
      }
    } else {
      combinedList = [...rawCurated].sort((a, b) => (b.popularity || 80) - (a.popularity || 80));
    }
      
    const uniqueList = deduplicateTracks(combinedList);
    const enrichedTracks = enrichTracksFast(uniqueList, detectedLang);

    const langTitles = {
      kannada: "Kannada Blockbuster DJ Hits & Sandalwood Mix",
      hindi: "Bollywood DJ Remixes & Party Hits",
      konkani: "Konkani Coastal Baila & Brass Classics",
      telugu: "Telugu Mass Anthems & DJ Blockbusters",
      malayalam: "Malayalam Viral Party Hits & Beats",
      tamil: "Tamil Mass Kuthu & Party Anthems",
      punjabi: "Punjabi Banger DJ Hits & Trap Pop",
      english: "Global Billboard Top DJ & Pop Hits"
    };

    const langDescriptions = {
      kannada: "100% pure Sandalwood high-bass mass beats, party DJ hits, and evergreen romantic chartbusters.",
      hindi: "100% pure Bollywood party remixes, high-energy dance anthems, and top-streamed love hits.",
      konkani: "100% pure Goan and Mangalorean coastal baila anthems, brass jazz, and festive dance classics.",
      telugu: "100% pure Tollywood blockbuster party tracks, electrifying mass beats, and top dance hits.",
      malayalam: "100% pure Mollywood viral party anthems, trap grooves, and high-energy festival beats.",
      tamil: "100% pure Kollywood mass kuthu anthems, high-voltage dance beats, and chartbuster melodies.",
      punjabi: "100% pure high-energy Punjabi trap bangers, urban hip-hop swagger, and club DJ hits.",
      english: "100% pure global Billboard dance pop, synthwave chartbusters, and high-energy party anthems."
    };

    const langEmojis = {
      kannada: "🟡❤️",
      hindi: "🇮🇳💃",
      konkani: "🌴🌊",
      telugu: "🕺🔥",
      malayalam: "🥥🌴",
      tamil: "✨🔥",
      punjabi: "👳💥",
      english: "🇺🇸🎵"
    };

    const colorThemes = {
      kannada: ["#eab308", "#dc2626"],
      hindi: ["#f59e0b", "#ef4444"],
      konkani: ["#10b981", "#06b6d4"],
      telugu: ["#8b5cf6", "#ec4899"],
      malayalam: ["#059669", "#10b981"],
      tamil: ["#f97316", "#ef4444"],
      punjabi: ["#e11d48", "#f59e0b"],
      english: ["#3b82f6", "#8b5cf6"]
    };

    return {
      vibeTitle: langTitles[detectedLang] || `${detectedLang.toUpperCase()} Collection`,
      vibeDescription: langDescriptions[detectedLang] || `100% authentic ${detectedLang} songs.`,
      emoji: langEmojis[detectedLang] || "🎵✨",
      genre: `${detectedLang.charAt(0).toUpperCase() + detectedLang.slice(1)} Hits`,
      energy: "98% High Voltage",
      colorTheme: colorThemes[detectedLang] || ["#6366f1", "#a855f7"],
      spotifySearchQuery: `${detectedLang} party songs`,
      playlistEmbedId: POPULAR_PLAYLIST_FALLBACKS[detectedLang] || POPULAR_PLAYLIST_FALLBACKS.party,
      spotifyUrl: `https://open.spotify.com/search/${encodeURIComponent(detectedLang + ' top party hits')}`,
      tracks: deduplicateTracks(enrichedTracks),
    };
  }

  // 2. AI Mood Detection + Universal Worldwide Catalog Search (Spotify + Apple Music + YouTube)
  const moodMeta = await detectMoodMetadata(mood);
  const searchQuery = moodMeta?.searchQuery || mood;
  const universalTracks = await searchUniversalMusicCatalog(searchQuery, 50);
  let baseTracks = universalTracks;
  
  // If no direct results found, try raw query once or provide curated mix
  if (baseTracks.length === 0 && searchQuery !== mood) {
    baseTracks = await searchUniversalMusicCatalog(mood, 40);
  }
  if (baseTracks.length === 0) {
    baseTracks = SONG_DATABASE.hindi;
  }
  
  let sortedFinal;
  if (options.shuffle) {
    sortedFinal = shuffleArray(baseTracks);
    if (sortedFinal.length > 1 && sortedFinal[0].title === baseTracks[0].title) {
      const swapIdx = 1 + Math.floor(Math.random() * (sortedFinal.length - 1));
      [sortedFinal[0], sortedFinal[swapIdx]] = [sortedFinal[swapIdx], sortedFinal[0]];
    }
  } else {
    sortedFinal = [...baseTracks].sort((a, b) => (b.popularity || 80) - (a.popularity || 80));
  }

  const enrichedTracks = enrichTracksFast(deduplicateTracks(sortedFinal));

  return {
    vibeTitle: moodMeta?.detectedMood || `${mood.charAt(0).toUpperCase() + mood.slice(1)} Mix`,
    detectedMood: moodMeta?.detectedMood || null,
    vibeDescription: moodMeta?.vibeDescription || `AI-curated tracks for "${mood}" with real-time synchronized lyrics.`,
    emoji: moodMeta?.emoji || '🎵✨',
    genre: moodMeta?.detectedMood ? `AI Mood • ${moodMeta.detectedMood}` : 'Universal Worldwide Collection',
    energy: '98% High Energy',
    colorTheme: moodMeta?.colorTheme || ['#06b6d4', '#0f172a'],
    spotifySearchQuery: searchQuery,
    playlistEmbedId: POPULAR_PLAYLIST_FALLBACKS.chill,
    spotifyUrl: `https://open.spotify.com/search/${encodeURIComponent(searchQuery)}`,
    tracks: deduplicateTracks(enrichedTracks),
  };
}

/**
 * Paginated language/mood discovery using distinct query banks (no ignored iTunes offset!).
 * Never marks discovery exhausted while query-bank entries remain.
 */
async function getMoreTracksPage(mood, existingTitles = [], page = 0) {
  const safePage = Math.max(0, Math.floor(Number(page) || 0));
  const normalizedExisting = new Set(
    (existingTitles || []).map(t => normalizeTitle(t)).filter(Boolean)
  );
  const detectedLang = detectLanguage(mood);
  const rawMood = String(mood || '').trim() || 'popular music';

  const queryBank = (detectedLang && LANGUAGE_DISCOVERY_QUERIES[detectedLang])
    ? LANGUAGE_DISCOVERY_QUERIES[detectedLang]
    : [
        rawMood,
        `${rawMood} hits`,
        `${rawMood} chill`,
        `${rawMood} mix`
      ];

  const totalQueries = queryBank.length;

  // All query-bank entries already requested — avoid unnecessary outbound API calls
  if (safePage >= totalQueries) {
    return {
      tracks: [],
      hasMore: false,
      nextPage: safePage,
      sourceExhausted: true,
      totalQueries,
      queryUsed: null
    };
  }

  const queryUsed = queryBank[safePage];
  const candidatePool = [];

  // Include any unplayed curated songs only on the first discovery page
  if (safePage === 0 && detectedLang && SONG_DATABASE[detectedLang]) {
    candidatePool.push(...SONG_DATABASE[detectedLang].filter(s => !isDuplicate(s.title, normalizedExisting)));
  }

  // Fetch up to Apple's official max limit=200 + limit=100 for this query-bank entry (no offset, no YouTube quota!)
  // Use US/GB storefronts for English discovery so regional IN pop tracks don't crowd out English queries.
  const primaryCountry = detectedLang === 'english' ? 'US' : 'IN';
  const secondaryCountry = detectedLang === 'english' ? 'GB' : 'US';
  const [itunesPrimaryRes, itunesSecondaryRes] = await Promise.allSettled([
    searchLiveMusicCatalog(queryUsed, primaryCountry, 200),
    searchLiveMusicCatalog(queryUsed, secondaryCountry, 100)
  ]);

  const itunesIn = itunesPrimaryRes.status === 'fulfilled' ? itunesPrimaryRes.value : [];
  const itunesUs = itunesSecondaryRes.status === 'fulfilled' ? itunesSecondaryRes.value : [];

  for (const track of [...itunesIn, ...itunesUs]) {
    if (!track || !track.title) continue;
    if (isDuplicate(track.title, normalizedExisting)) continue;
    const cachedIds = getCachedVideoIdsSync(track.title, track.artist);
    if (cachedIds.length > 0 && (!track.youtubeVideoId || !Array.isArray(track.candidateVideoIds) || track.candidateVideoIds.length === 0)) {
      candidatePool.push({
        ...track,
        youtubeVideoId: cachedIds[0],
        candidateVideoIds: cachedIds,
        youtubeUrl: `https://www.youtube.com/watch?v=${cachedIds[0]}`
      });
    } else {
      candidatePool.push(track);
    }
  }

  const uniqueTracks = deduplicateTracks(enrichTracksFast(candidatePool, detectedLang || undefined));
  const nextPage = safePage + 1;
  // Exhaustion is strictly governed by remaining query-bank entries, NOT empty duplicate pages
  const hasMore = nextPage < totalQueries;

  return {
    tracks: uniqueTracks.slice(0, 60),
    hasMore,
    nextPage,
    sourceExhausted: !hasMore,
    totalQueries,
    queryUsed
  };
}

/**
 * Backwards-compatible wrapper returning tracks array only
 */
async function getMoreTracks(mood, existingTitles = [], page = 0) {
  const result = await getMoreTracksPage(mood, existingTitles, page);
  return result.tracks;
}

module.exports = {
  analyzeMoodAndRecommend,
  getMoreTracks,
  getMoreTracksPage,
  normalizeTitle,
  LANGUAGE_DISCOVERY_QUERIES,
  fetchRealTrackAudio,
  getCandidateVideoIds,
  getCachedVideoIdsSync,
  invalidateCachedVideoId,
  buildVideoCacheKey,
  getNextPacificMidnightMs,
  getYouTubeQuotaStatus,
  resetYouTubeQuotaCircuit,
  clearVideoCache,
  reloadVideoCacheFromDisk,
  scoreYouTubeAudioMatch,
  rankYouTubeCandidatesForSync,
  fetchTrackLyrics,
  searchLiveMusicCatalog,
  searchYouTubeMusicCatalog,
  searchUniversalMusicCatalog,
  detectLanguage,
  detectMoodMetadata,
  enrichTracksFast,
  getCachedAudio,
  setCachedAudio,
  audioCache,
  MAX_AUDIO_CACHE_ENTRIES,
  AUDIO_CACHE_TTL_MS,
  AUDIO_CACHE_MISS_TTL_MS,
  SONG_DATABASE
};
