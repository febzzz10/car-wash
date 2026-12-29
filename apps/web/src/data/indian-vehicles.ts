import type { VehicleType } from "@washpro/contracts";

export interface AutocompleteSuggestion {
  readonly name: string;
  readonly swatch?: string;
}

export const VEHICLE_CATALOG: Readonly<
  Record<VehicleType, Readonly<Record<string, readonly string[]>>>
> = {
  TWO_WHEELER: {
    Hero: [
      "Splendor Plus",
      "Splendor Plus XTEC",
      "Super Splendor",
      "Super Splendor XTEC",
      "HF Deluxe",
      "HF 100",
      "Passion Plus",
      "Passion Pro",
      "Passion XTEC",
      "Glamour",
      "Glamour XTEC",
      "Xtreme 125R",
      "Xtreme 160R",
      "Xtreme 160R 4V",
      "Xtreme 200S",
      "Xpulse 200 4V",
      "Xpulse 200T",
      "Mavrick 440",
      "Karizma XMR",
      "Karizma ZMR",
      "Karizma R",
      "Pleasure Plus",
      "Destini 125",
      "Maestro Edge 110",
      "Maestro Edge 125",
      "Xoom 110",
      "Xoom 125",
      "Xoom 160",
      "Vida V1",
      "Vida V2",
      "CD Dawn",
      "CD Deluxe",
      "CBZ Xtreme",
      "Hunk",
      "Achiever",
      "Ignitor",
      "Duet",
    ],
    Honda: [
      "Activa 6G",
      "Activa 125",
      "Activa H-Smart",
      "Activa 5G",
      "Activa 4G",
      "Activa 3G",
      "Activa i",
      "Activa e:",
      "Dio",
      "Dio 125",
      "Grazia",
      "Aviator",
      "Shine 100",
      "Shine 125",
      "CB Shine",
      "SP 125",
      "SP 160",
      "Unicorn",
      "CB Unicorn 150",
      "CB Unicorn 160",
      "Hornet 2.0",
      "CB Hornet 160R",
      "CB200X",
      "CB300F",
      "CB300R",
      "H'ness CB350",
      "CB350",
      "CB350RS",
      "NX500",
      "CBR150R",
      "CBR250R",
      "CBR650R",
      "CB650R",
      "Transalp XL750",
      "Africa Twin",
      "Gold Wing",
      "Livo",
      "Dream Yuga",
      "Dream Neo",
      "CD 110 Dream",
      "XBlade",
      "Navi",
      "Cliq",
      "QC1",
    ],
    TVS: [
      "Jupiter",
      "Jupiter 110",
      "Jupiter 125",
      "NTORQ 125",
      "Scooty Pep+",
      "Scooty Zest 110",
      "Scooty Streak",
      "Wego",
      "iQube",
      "iQube S",
      "iQube ST",
      "Apache RTR 160",
      "Apache RTR 160 4V",
      "Apache RTR 180",
      "Apache RTR 200 4V",
      "Apache RR 310",
      "Apache RTR 310",
      "Raider 125",
      "Ronin",
      "Radeon",
      "Sport",
      "Star City Plus",
      "XL100",
      "XL Super",
      "Victor",
      "Phoenix 125",
      "Fiero",
      "TVS X",
    ],
    Bajaj: [
      "Pulsar 125",
      "Pulsar NS125",
      "Pulsar N125",
      "Pulsar 150",
      "Pulsar P150",
      "Pulsar N150",
      "Pulsar N160",
      "Pulsar NS160",
      "Pulsar 180",
      "Pulsar NS200",
      "Pulsar RS200",
      "Pulsar 220F",
      "Pulsar N250",
      "Pulsar F250",
      "Pulsar NS400Z",
      "Dominar 250",
      "Dominar 400",
      "Avenger Street 160",
      "Avenger Cruise 220",
      "Avenger Street 220",
      "Platina 100",
      "Platina 110",
      "CT 100",
      "CT 110X",
      "CT 125X",
      "Freedom 125",
      "Discover 100",
      "Discover 125",
      "Discover 150",
      "V12",
      "V15",
      "Boxer",
      "Caliber",
    ],
    "Bajaj Chetak": [
      "Chetak 2903",
      "Chetak 3201",
      "Chetak 3202",
      "Chetak 3501",
      "Chetak 3502",
      "Chetak 3503",
      "Chetak Urbane",
      "Chetak Premium",
      "Chetak Classic",
    ],
    "Royal Enfield": [
      "Classic 350",
      "Classic 500",
      "Bullet 350",
      "Bullet 500",
      "Hunter 350",
      "Meteor 350",
      "Super Meteor 650",
      "Himalayan 411",
      "Himalayan 450",
      "Guerrilla 450",
      "Scram 411",
      "Scram 440",
      "Interceptor 650",
      "Continental GT 650",
      "Continental GT 535",
      "Shotgun 650",
      "Bear 650",
      "Classic 650",
      "Goan Classic 350",
      "Thunderbird 350",
      "Thunderbird 350X",
      "Thunderbird 500",
    ],
    Yamaha: [
      "FZ-S Fi V3",
      "FZ-S Fi V4",
      "FZ Fi",
      "FZ-X",
      "FZ25",
      "FZS 25",
      "FZ16",
      "MT-15 V2",
      "MT-03",
      "R15 V4",
      "R15M",
      "R15 S",
      "R15 V3",
      "R3",
      "Aerox 155",
      "RayZR 125",
      "RayZR Street Rally",
      "Fascino 125",
      "Saluto",
      "SZ-RR",
      "Fazer",
      "RX100",
      "RX135",
      "RXZ",
    ],
    Suzuki: [
      "Access 125",
      "Burgman Street",
      "Burgman Street EX",
      "Avenis 125",
      "Gixxer 150",
      "Gixxer SF 150",
      "Gixxer 250",
      "Gixxer SF 250",
      "V-Strom SX",
      "V-Strom 800DE",
      "Intruder 150",
      "Hayabusa",
      "Katana",
      "Hayate",
      "Swish 125",
      "Let's",
      "Slingshot",
      "Samurai",
    ],
    KTM: [
      "125 Duke",
      "200 Duke",
      "250 Duke",
      "390 Duke",
      "RC 125",
      "RC 200",
      "RC 390",
      "250 Adventure",
      "390 Adventure",
      "390 Adventure X",
      "390 Enduro R",
      "890 Duke R",
      "890 Adventure R",
      "1390 Super Duke R",
    ],
    Jawa: [
      "Jawa 42",
      "Jawa 42 Bobber",
      "Jawa 42 FJ",
      "Jawa 350",
      "Jawa Perak",
      "Jawa Classic",
      "Jawa Standard",
    ],
    Yezdi: ["Roadster", "Scrambler", "Adventure"],
    "Ola Electric": [
      "S1 Pro",
      "S1 Air",
      "S1 X",
      "S1 X+",
      "S1",
      "Roadster X",
      "Roadster",
    ],
    Ather: ["450X", "450S", "450 Apex", "Rizta", "Rizta S", "Rizta Z", "450 Plus"],
    Aprilia: [
      "SR 125",
      "SR 160",
      "SXR 125",
      "SXR 160",
      "Storm 125",
      "RS 457",
      "Tuono 457",
      "RS 660",
      "Tuono 660",
      "RSV4",
    ],
    Vespa: [
      "ZX 125",
      "VXL 125",
      "VXL 150",
      "SXL 125",
      "SXL 150",
      "Elegante 150",
      "Racing Sixties",
      "Notte 125",
      "Dual 125",
      "Urban Club",
    ],
    "Harley-Davidson": [
      "X440",
      "Nightster",
      "Sportster S",
      "Iron 883",
      "Forty-Eight",
      "Street 750",
      "Fat Boy",
      "Fat Bob",
      "Heritage Classic",
      "Pan America 1250",
      "Breakout",
      "Street Glide",
      "Road Glide",
    ],
    Triumph: [
      "Speed 400",
      "Scrambler 400 X",
      "Speed T4",
      "Trident 660",
      "Tiger Sport 660",
      "Daytona 660",
      "Street Triple R",
      "Street Triple RS",
      "Speed Twin 900",
      "Speed Twin 1200",
      "Bonneville T100",
      "Bonneville T120",
      "Bonneville Bobber",
      "Tiger 900",
      "Tiger 1200",
      "Rocket 3",
    ],
    Kawasaki: [
      "Ninja 300",
      "Ninja 400",
      "Ninja 500",
      "Ninja 650",
      "Ninja ZX-4R",
      "Ninja ZX-6R",
      "Ninja ZX-10R",
      "Z650",
      "Z900",
      "Z900RS",
      "Eliminator",
      "Vulcan S",
      "Versys 650",
      "Versys 1000",
      "W175",
    ],
    "BMW Motorrad": [
      "G 310 R",
      "G 310 GS",
      "G 310 RR",
      "F 900 R",
      "F 900 XR",
      "F 850 GS",
      "F 900 GS",
      "S 1000 RR",
      "S 1000 R",
      "R 1250 GS",
      "R 1300 GS",
      "R nineT",
      "CE 04",
      "CE 02",
    ],
    Ducati: [
      "Monster",
      "Scrambler Icon",
      "Scrambler Full Throttle",
      "Panigale V2",
      "Panigale V4",
      "Streetfighter V2",
      "Streetfighter V4",
      "Multistrada V2",
      "Multistrada V4",
      "Diavel V4",
      "Hypermotard 950",
      "SuperSport 950",
      "DesertX",
    ],
    Benelli: [
      "Imperiale 400",
      "TRK 502",
      "TRK 502X",
      "502C",
      "Leoncino 500",
      "TNT 300",
      "TNT 600i",
    ],
    Husqvarna: ["Svartpilen 250", "Vitpilen 250", "Svartpilen 401", "Vitpilen 401"],
    "Hero Electric": [
      "Optima CX",
      "Optima LX",
      "Photon",
      "NYX",
      "Atria",
      "Eddy",
      "Flash",
    ],
    Ampere: ["Nexus", "Magnus EX", "Magnus Neo", "Primus", "Zeal EX", "Reo Li"],
    Revolt: ["RV400", "RV400 BRZ", "RV1", "RV1+"],
    "Simple Energy": ["Simple One", "Simple Dot One"],
    River: ["Indie"],
    Ultraviolette: ["F77", "F77 Mach 2"],
    Okinawa: ["PraisePro", "iPraise+", "Ridge+", "Okhi-90", "Dual 100", "Lite"],
    "Bounce Infinity": ["E1", "E1+"],
    BSA: ["Gold Star 650"],
    Keeway: ["SR125", "SR250", "K-Light 250V", "V302C", "Sixties 300i", "Vieste 300"],
  },
  THREE_WHEELER: {
    Bajaj: [
      "RE Compact",
      "RE Compact 4S",
      "RE Compact CNG",
      "RE Compact LPG",
      "RE Optima",
      "RE Optima Cargo",
      "RE Maxima Z",
      "RE Maxima C",
      "Maxima XL Cargo",
      "GoGo P5009",
      "GoGo P5012",
      "GoGo P7012",
      "WEGO P9018",
      "Qute",
    ],
    Piaggio: [
      "Ape City",
      "Ape City+",
      "Ape Auto DX",
      "Ape Auto+",
      "Ape Xtra LDX",
      "Ape Xtra Classic",
      "Ape Xtra HT",
      "Ape E-City",
      "Ape E-City FX",
      "Ape E-Xtra",
      "Ape E-Xtra FX",
    ],
    Mahindra: [
      "Alfa Passenger",
      "Alfa Load",
      "Alfa Plus",
      "Alfa Comfy",
      "Treo",
      "Treo Yaari",
      "Treo Zor",
      "Treo Plus",
      "Zor Grand",
      "e-Alfa Mini",
      "e-Alfa Super",
      "e-Alfa Cargo",
      "Udo",
    ],
    TVS: [
      "King Deluxe",
      "King Duramax",
      "King Duramax Plus",
      "King Kargo",
      "King EV Max",
    ],
    Atul: [
      "Gem Paxx",
      "Gem Cargo",
      "Shakti",
      "Gemini",
      "Rik",
      "Elite",
      "Energie",
      "Mobili",
      "Smart",
    ],
    Euler: ["HiLoad EV", "HiLoad DV", "Neo HiRange", "Neo HiCity"],
    Kinetic: ["Safar Smart", "Safar Jumbo", "Safar Shakti", "Super DX"],
    "Montra Electric": ["Super Auto", "Super Cargo"],
    "Omega Seiki Mobility": ["Rage+", "Rage+ Frost", "Stream", "Stream City", "Swayamgati"],
    Lohia: ["Humrahi", "Narain", "Humsafar"],
    Altigreen: ["neEV", "neEV High Deck", "neEV Low Deck", "neEV Flatbed"],
  },
  FOUR_WHEELER: {
    "Maruti Suzuki": [
      "Alto 800",
      "Alto K10",
      "S-Presso",
      "Celerio",
      "WagonR",
      "Ignis",
      "Swift",
      "Dzire",
      "Baleno",
      "Fronx",
      "Brezza",
      "Vitara Brezza",
      "Grand Vitara",
      "Jimny",
      "Ertiga",
      "XL6",
      "Invicto",
      "Eeco",
      "Ciaz",
      "S-Cross",
      "Ritz",
      "Zen",
      "Zen Estilo",
      "Esteem",
      "A-Star",
      "SX4",
      "Omni",
      "Gypsy",
      "800",
      "Super Carry",
      "Tour S",
      "Tour H1",
      "Tour M",
    ],
    Hyundai: [
      "Grand i10 Nios",
      "Grand i10",
      "i10",
      "i20",
      "i20 N Line",
      "i20 Active",
      "Aura",
      "Xcent",
      "Exter",
      "Venue",
      "Venue N Line",
      "Creta",
      "Creta N Line",
      "Creta Electric",
      "Alcazar",
      "Verna",
      "Elantra",
      "Tucson",
      "Ioniq 5",
      "Kona Electric",
      "Santro",
      "Eon",
      "Accent",
      "Getz",
      "Santa Fe",
    ],
    Tata: [
      "Tiago",
      "Tiago EV",
      "Tiago NRG",
      "Tigor",
      "Tigor EV",
      "Altroz",
      "Altroz Racer",
      "Punch",
      "Punch EV",
      "Nexon",
      "Nexon EV",
      "Curvv",
      "Curvv EV",
      "Harrier",
      "Harrier EV",
      "Safari",
      "Safari Storme",
      "Hexa",
      "Zest",
      "Bolt",
      "Indica",
      "Indica Vista",
      "Indigo",
      "Indigo eCS",
      "Manza",
      "Sumo",
      "Sumo Gold",
      "Aria",
      "Nano",
      "Sierra",
      "Xpres-T EV",
    ],
    Mahindra: [
      "Thar",
      "Thar Roxx",
      "Scorpio Classic",
      "Scorpio-N",
      "XUV300",
      "XUV 3XO",
      "XUV400 EV",
      "XUV500",
      "XUV700",
      "Bolero",
      "Bolero Neo",
      "Bolero Neo Plus",
      "Marazzo",
      "KUV100",
      "TUV300",
      "Xylo",
      "Quanto",
      "NuvoSport",
      "Alturas G4",
      "Verito",
      "eVerito",
      "BE 6",
      "XEV 9e",
      "Jeeps",
    ],
    Toyota: [
      "Glanza",
      "Urban Cruiser",
      "Urban Cruiser Taisor",
      "Urban Cruiser Hyryder",
      "Rumion",
      "Innova Crysta",
      "Innova Hycross",
      "Innova",
      "Fortuner",
      "Fortuner Legender",
      "Hilux",
      "Camry",
      "Vellfire",
      "Land Cruiser 300",
      "Land Cruiser Prado",
      "Etios",
      "Etios Liva",
      "Etios Cross",
      "Corolla Altis",
      "Yaris",
      "Qualis",
    ],
    Kia: [
      "Sonet",
      "Seltos",
      "Carens",
      "Syros",
      "Carnival",
      "EV6",
      "EV9",
    ],
    Honda: [
      "Amaze",
      "City",
      "City e:HEV",
      "Elevate",
      "Civic",
      "Jazz",
      "WR-V",
      "BR-V",
      "CR-V",
      "Brio",
      "Mobilio",
      "Accord",
    ],
    Volkswagen: [
      "Polo",
      "Vento",
      "Ameo",
      "Virtus",
      "Taigun",
      "Tiguan",
      "T-Roc",
      "Jetta",
      "Passat",
      "Golf GTI",
    ],
    Skoda: [
      "Slavia",
      "Kushaq",
      "Kylaq",
      "Kodiaq",
      "Superb",
      "Octavia",
      "Rapid",
      "Karoq",
      "Fabia",
      "Laura",
      "Yeti",
    ],
    MG: [
      "Comet EV",
      "Windsor EV",
      "Astor",
      "ZS EV",
      "Hector",
      "Hector Plus",
      "Gloster",
      "Cyberster",
      "M9",
    ],
    Renault: [
      "Kwid",
      "Triber",
      "Kiger",
      "Duster",
      "Captur",
      "Lodgy",
      "Pulse",
      "Scala",
      "Fluence",
    ],
    Nissan: [
      "Magnite",
      "Kicks",
      "Terrano",
      "Micra",
      "Sunny",
      "Evalia",
      "X-Trail",
      "GT-R",
    ],
    Ford: [
      "EcoSport",
      "Endeavour",
      "Figo",
      "Figo Aspire",
      "Freestyle",
      "Fiesta",
      "Ikon",
      "Mustang",
      "Fusion",
    ],
    Jeep: ["Compass", "Meridian", "Wrangler", "Grand Cherokee"],
    Citroen: ["C3", "eC3", "C3 Aircross", "Basalt", "C5 Aircross"],
    BYD: ["Atto 3", "Seal", "eMAX 7", "Sealion 7", "e6"],
    BMW: [
      "2 Series Gran Coupe",
      "3 Series",
      "3 Series Gran Limousine",
      "5 Series",
      "7 Series",
      "X1",
      "X3",
      "X4",
      "X5",
      "X6",
      "X7",
      "Z4",
      "M2",
      "M340i",
      "M4",
      "M5",
      "iX1",
      "i4",
      "i5",
      "i7",
      "iX",
    ],
    "Mercedes-Benz": [
      "A-Class Limousine",
      "C-Class",
      "E-Class",
      "S-Class",
      "GLA",
      "GLB",
      "GLC",
      "GLE",
      "GLS",
      "G-Class",
      "EQA",
      "EQB",
      "EQE",
      "EQS",
      "AMG A45",
      "AMG C43",
      "AMG GLC 43",
      "AMG G63",
      "Maybach S-Class",
      "Maybach GLS",
    ],
    Audi: [
      "A4",
      "A6",
      "A8 L",
      "Q3",
      "Q3 Sportback",
      "Q5",
      "Q7",
      "Q8",
      "Q8 e-tron",
      "e-tron GT",
      "RS5",
      "RS Q8",
      "S5 Sportback",
    ],
    Volvo: ["XC40", "XC40 Recharge", "EX40", "C40 Recharge", "EC40", "XC60", "XC90", "S90"],
    Lexus: ["ES", "NX", "RX", "LX", "LM", "LS"],
    Porsche: [
      "911",
      "718 Cayman",
      "718 Boxster",
      "Macan",
      "Macan Electric",
      "Cayenne",
      "Panamera",
      "Taycan",
    ],
    "Land Rover": [
      "Defender",
      "Discovery",
      "Discovery Sport",
      "Range Rover",
      "Range Rover Sport",
      "Range Rover Velar",
      "Range Rover Evoque",
    ],
    Jaguar: ["F-Pace", "I-Pace", "XF", "XE", "F-Type"],
    Mini: ["Cooper S", "Cooper SE", "Countryman", "Countryman Electric"],
    Force: ["Gurkha", "Gurkha 5-Door", "Trax Cruiser", "Urbania", "Traveller"],
    Isuzu: ["D-Max V-Cross", "Hi-Lander", "MU-X", "S-Cab"],
    Chevrolet: [
      "Beat",
      "Spark",
      "Sail",
      "Sail U-VA",
      "Cruze",
      "Aveo",
      "Optra",
      "Tavera",
      "Enjoy",
      "Trailblazer",
      "Captiva",
    ],
    Fiat: ["Punto", "Linea", "Avventura", "Abarth Punto", "Palio", "Urban Cross"],
    Datsun: ["GO", "GO+", "redi-GO"],
    Mitsubishi: ["Pajero Sport", "Outlander", "Lancer", "Cedia", "Montero"],
    Premier: ["Padmini", "Rio"],
    "Hindustan Motors": ["Ambassador", "Contessa"],
    SsangYong: ["Rexton"],
    Maserati: ["Grecale", "Levante", "Ghibli", "Quattroporte", "MC20", "GranTurismo"],
    Ferrari: ["296 GTB", "Roma", "Purosangue", "SF90 Stradale"],
    Lamborghini: ["Urus", "Huracan", "Revuelto", "Temerario"],
    Bentley: ["Bentayga", "Continental GT", "Flying Spur"],
    "Rolls-Royce": ["Ghost", "Phantom", "Cullinan", "Spectre"],
    "Aston Martin": ["Vantage", "DB12", "DBX707"],
    Tesla: ["Model 3", "Model Y", "Model S", "Model X"],
  },
};

export const VEHICLE_COLOURS: readonly AutocompleteSuggestion[] = [
  { name: "White", swatch: "#FFFFFF" },
  { name: "Pearl White", swatch: "#F8F7F4" },
  { name: "Off White", swatch: "#F5F2EB" },
  { name: "Ivory", swatch: "#FFFFF0" },
  { name: "Cream", swatch: "#FFFDD0" },
  { name: "Black", swatch: "#111827" },
  { name: "Jet Black", swatch: "#0A0A0A" },
  { name: "Matte Black", swatch: "#262626" },
  { name: "Gloss Black", swatch: "linear-gradient(135deg, #374151 0%, #030712 100%)" },
  { name: "Silver", swatch: "#C0C0C0" },
  { name: "Metallic Silver", swatch: "linear-gradient(135deg, #E5E7EB 0%, #9CA3AF 100%)" },
  { name: "Champagne Silver", swatch: "#D6CFC2" },
  { name: "Grey", swatch: "#808080" },
  { name: "Light Grey", swatch: "#D1D5DB" },
  { name: "Dark Grey", swatch: "#4B5563" },
  { name: "Charcoal Grey", swatch: "#36454F" },
  { name: "Gunmetal Grey", swatch: "#4A525A" },
  { name: "Matte Grey", swatch: "#6B7280" },
  { name: "Red", swatch: "#DC2626" },
  { name: "Cherry Red", swatch: "#B91C1C" },
  { name: "Crimson Red", swatch: "#991B1B" },
  { name: "Wine Red", swatch: "#722F37" },
  { name: "Matte Red", swatch: "#C24141" },
  { name: "Maroon", swatch: "#6B1D2B" },
  { name: "Burgundy", swatch: "#5D1A2B" },
  { name: "Blue", swatch: "#2563EB" },
  { name: "Navy Blue", swatch: "#1E3A8A" },
  { name: "Dark Blue", swatch: "#1D4ED8" },
  { name: "Royal Blue", swatch: "#3B5998" },
  { name: "Sky Blue", swatch: "#38BDF8" },
  { name: "Light Blue", swatch: "#93C5FD" },
  { name: "Metallic Blue", swatch: "linear-gradient(135deg, #60A5FA 0%, #1E40AF 100%)" },
  { name: "Teal", swatch: "#0D9488" },
  { name: "Turquoise", swatch: "#14B8A6" },
  { name: "Green", swatch: "#16A34A" },
  { name: "Dark Green", swatch: "#166534" },
  { name: "Olive Green", swatch: "#556B2F" },
  { name: "Forest Green", swatch: "#224B34" },
  { name: "Mint Green", swatch: "#6EE7B7" },
  { name: "Lime Green", swatch: "#84CC16" },
  { name: "Yellow", swatch: "#EAB308" },
  { name: "Mustard Yellow", swatch: "#CA8A04" },
  { name: "Neon Yellow", swatch: "#D9F99D" },
  { name: "Orange", swatch: "#F97316" },
  { name: "Burnt Orange", swatch: "#C2410C" },
  { name: "Copper", swatch: "#B87333" },
  { name: "Brown", swatch: "#78350F" },
  { name: "Dark Brown", swatch: "#4A2C2A" },
  { name: "Espresso Brown", swatch: "#3B241E" },
  { name: "Bronze", swatch: "#8C6239" },
  { name: "Beige", swatch: "#D6C6A5" },
  { name: "Sand", swatch: "#C2B280" },
  { name: "Gold", swatch: "#D4AF37" },
  { name: "Champagne", swatch: "#E7D5B8" },
  { name: "Purple", swatch: "#7E22CE" },
  { name: "Violet", swatch: "#8B5CF6" },
  { name: "Pink", swatch: "#EC4899" },
  { name: "Rose Gold", swatch: "#B76E79" },
  { name: "Dual-Tone", swatch: "linear-gradient(135deg, #1E3A8A 50%, #F8FAFC 50%)" },
  { name: "Dual-Tone White & Black", swatch: "linear-gradient(135deg, #FFFFFF 50%, #111827 50%)" },
  { name: "Dual-Tone Red & Black", swatch: "linear-gradient(135deg, #DC2626 50%, #111827 50%)" },
  { name: "Dual-Tone Blue & Black", swatch: "linear-gradient(135deg, #2563EB 50%, #111827 50%)" },
  { name: "Dual-Tone Silver & Black", swatch: "linear-gradient(135deg, #C0C0C0 50%, #111827 50%)" },
];

export function normalizeLookupKey(value: string): string {
  return value.trim().replace(/\s+/gu, " ").toLowerCase();
}

const VEHICLE_TYPES: readonly VehicleType[] = [
  "TWO_WHEELER",
  "THREE_WHEELER",
  "FOUR_WHEELER",
];

function findMakeEntry(
  vehicleType: VehicleType,
  makeKey: string,
): readonly string[] | null {
  const makes = VEHICLE_CATALOG[vehicleType];
  for (const [makeName, models] of Object.entries(makes)) {
    if (normalizeLookupKey(makeName) === makeKey) {
      return models;
    }
  }
  return null;
}

export function getMakesForVehicleType(
  vehicleType?: VehicleType | "",
): readonly string[] {
  if (vehicleType !== undefined && vehicleType !== "") {
    return Object.keys(VEHICLE_CATALOG[vehicleType]);
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const type of VEHICLE_TYPES) {
    for (const make of Object.keys(VEHICLE_CATALOG[type])) {
      const key = normalizeLookupKey(make);
      if (!seen.has(key)) {
        seen.add(key);
        result.push(make);
      }
    }
  }
  return result;
}

export function getModelsForMake(
  vehicleType: VehicleType | "" | undefined,
  make: string | undefined,
): readonly string[] {
  const makeKey = make !== undefined ? normalizeLookupKey(make) : "";
  const seen = new Set<string>();
  const result: string[] = [];
  const pushUnique = (models: readonly string[]) => {
    for (const model of models) {
      const key = normalizeLookupKey(model);
      if (!seen.has(key)) {
        seen.add(key);
        result.push(model);
      }
    }
  };

  const types =
    vehicleType !== undefined && vehicleType !== ""
      ? ([vehicleType] as const)
      : VEHICLE_TYPES;

  if (makeKey !== "") {
    for (const type of types) {
      const models = findMakeEntry(type, makeKey);
      if (models !== null) pushUnique(models);
    }
    return result;
  }

  for (const type of types) {
    for (const models of Object.values(VEHICLE_CATALOG[type])) {
      pushUnique(models);
    }
  }
  return result;
}

export function isRemoteMakeCompatible(
  makeName: string,
  vehicleType?: VehicleType | "",
): boolean {
  if (vehicleType === undefined || vehicleType === "") return true;
  const key = normalizeLookupKey(makeName);
  if (key === "") return false;
  if (findMakeEntry(vehicleType, key) !== null) return true;
  for (const otherType of VEHICLE_TYPES) {
    if (otherType === vehicleType) continue;
    if (findMakeEntry(otherType, key) !== null) return false;
  }
  // Custom DB make not belonging to any other vehicle type catalog
  return true;
}

export function isRemoteModelCompatible(
  modelName: string,
  vehicleType: VehicleType | "" | undefined,
  make: string | undefined,
): boolean {
  const modelKey = normalizeLookupKey(modelName);
  if (modelKey === "") return false;
  const makeKey = make !== undefined ? normalizeLookupKey(make) : "";
  if (makeKey === "") return true;

  const types =
    vehicleType !== undefined && vehicleType !== ""
      ? ([vehicleType] as const)
      : VEHICLE_TYPES;

  let matchedCatalogMake = false;
  for (const type of types) {
    const models = findMakeEntry(type, makeKey);
    if (models !== null) {
      matchedCatalogMake = true;
      if (models.some((m) => normalizeLookupKey(m) === modelKey)) {
        return true;
      }
    }
  }
  if (!matchedCatalogMake) return true;

  // Exclude models that explicitly belong to another catalog make
  for (const type of VEHICLE_TYPES) {
    for (const [catalogMake, models] of Object.entries(VEHICLE_CATALOG[type])) {
      if (normalizeLookupKey(catalogMake) === makeKey) continue;
      if (models.some((m) => normalizeLookupKey(m) === modelKey)) {
        return false;
      }
    }
  }
  // Keep custom DB models
  return true;
}

export function filterAndMergeSuggestions(
  query: string,
  localItems: readonly AutocompleteSuggestion[],
  remoteItems: readonly AutocompleteSuggestion[] = [],
  maxResults = 25,
): readonly AutocompleteSuggestion[] {
  const seen = new Set<string>();
  const merged: AutocompleteSuggestion[] = [];

  for (const item of localItems) {
    const key = normalizeLookupKey(item.name);
    if (key === "" || seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
  }
  for (const item of remoteItems) {
    const key = normalizeLookupKey(item.name);
    if (key === "" || seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
  }

  const normalizedQuery = normalizeLookupKey(query);
  if (normalizedQuery === "") {
    return merged.slice(0, maxResults);
  }

  const exact: AutocompleteSuggestion[] = [];
  const startsWith: AutocompleteSuggestion[] = [];
  const includes: AutocompleteSuggestion[] = [];

  for (const item of merged) {
    const key = normalizeLookupKey(item.name);
    if (key === normalizedQuery) {
      exact.push(item);
    } else if (key.startsWith(normalizedQuery)) {
      startsWith.push(item);
    } else if (key.includes(normalizedQuery)) {
      includes.push(item);
    }
  }

  startsWith.sort((a, b) => a.name.localeCompare(b.name));
  includes.sort((a, b) => a.name.localeCompare(b.name));

  return [...exact, ...startsWith, ...includes].slice(0, maxResults);
}
