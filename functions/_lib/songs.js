// functions/_lib/songs.js
// Pure ESM curated song database & discovery query banks for Cloudflare Pages Functions.
// Synced from server/moodService.js (including Stage D Konkani artwork fixes).

export const POPULAR_PLAYLIST_FALLBACKS = {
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

export const LANGUAGE_DISCOVERY_QUERIES = {
  "konkani": [
    "Konkani",
    "Goan Konkani",
    "Mangalorean Konkani",
    "Konkani baila",
    "Konkani songs",
    "Konkani love songs",
    "Lorna Konkani",
    "Wilfy Rebimbus",
    "Konkani devotional",
    "Konkani hymns"
  ],
  "kannada": [
    "Kannada hits",
    "Sandalwood hits",
    "Kannada melody",
    "Kannada mass",
    "Kannada love songs",
    "Kannada movie songs",
    "Kannada classics"
  ],
  "hindi": [
    "Bollywood hits",
    "Hindi romantic",
    "Bollywood romantic",
    "Hindi party",
    "Bollywood party",
    "Bollywood retro",
    "Arijit Singh"
  ],
  "telugu": [
    "Telugu hits",
    "Telugu melody",
    "Telugu love songs",
    "Telugu movie songs",
    "Telugu classics",
    "Devi Sri Prasad Telugu"
  ],
  "malayalam": [
    "Malayalam hits",
    "Malayalam love songs",
    "Malayalam movie songs",
    "Malayalam party",
    "Vineeth Sreenivasan"
  ],
  "tamil": [
    "Tamil hits",
    "Kollywood kuthu",
    "Tamil love songs",
    "Tamil movie songs",
    "Ilaiyaraaja Tamil"
  ],
  "punjabi": [
    "Punjabi hits",
    "Punjabi love songs",
    "Diljit Dosanjh",
    "Punjabi classics",
    "Punjabi trap"
  ],
  "english": [
    "English pop songs",
    "Classic rock songs",
    "Modern R&B hits",
    "Acoustic singer songwriter",
    "Dance pop hits",
    "Indie pop chill"
  ]
};

export const SONG_DATABASE = {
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
