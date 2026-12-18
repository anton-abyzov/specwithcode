// @effect-diagnostics nodeBuiltinImport:off -- independent verifier for the stored scrypt format.
import * as NodeCrypto from "node:crypto";
import { vi } from "vite-plus/test";
import { expect, it } from "@effect/vitest";
import { generatePasscode, matchesPasscode } from "./passcode.ts";
import { passcodeWords } from "./passcodeWords.ts";
vi.mock("node:crypto", async (original) => {
  const crypto = await original<typeof NodeCrypto>();
  return { ...crypto, scrypt: vi.fn(crypto.scrypt) };
});

// Excluded pronunciations, spelling variants and confusing dictation candidates.
const blocked = new Set(
  `
abbey able abort absolute abuse accent accept accident accord ache acre actor adapter addict
addition address adult advice advisor aerial aeroplane affect again ageing airplane aisle
alcohol algae align alley allowed aloud alpha altar alter alternate aluminium aluminum ample
analogue analyse anchor angel angry animals anise answer appetite apple apricot arbor area
arena argon armor armour army arrest arrow ascent aster attack audio august aunt author autumn
axle bachelor back backup badger bagel baker bald ball band bandana banister bank baptize barb
barber bare bark barrel barrier base basement basil bass batch bath bawl bayonet bazaar beach
bead beagle beak beam bean beans bear beard beat beaver beech been beer beet beetle behavior
behaviour bell bellows below berry beryl best better bill birch bird birth bite bitter bizarre
blank blazing blessed blew bliss blizzard block blond blood bloody bloom blow blue blues bluish
boar board body boil bold bolt bomb bone boot boots border bored born borrow boss bottle
boulder boulevard bowl bowling bracket brake branch brand brass bread break breath breathe
breeze briar brick bright broad broccoli bronze brook broom brown buckle build bunny buoy
burden burger burn burner burrow bush business bustle busy buyer cable cache calendar call calm
camera camp candle candy canvas canyon caper capital captain carbon care carrot carry case cash
casino castle catalog catalogue catch caught cause cedar ceiling cell cellar center centre
cereal chain chalk chance channel charity chase check checker cheetah chef cheque cherry chess
chestnut chews chili chilly chin choice choose chop chord chubby cider cite city clam clap
class clay clean clear clerk clever click cliff climb clip clock close clothes club coal coarse
coast coat cocoa code coffee coin collar college collie colonel color colorful colour column
comb come company condor conduct cone conflict congress content contract cook cool copper copy
coral corn corner cost costly cotton cough council counselor courier course court cozy crab
crack craft crane crawl crazy cream creamy creek crew crime crisp cross crow crown cruel cruise
cruiser crystal cube curl curly currant current curry curtain cymbal cypress dagger daily dairy
daisy dance dancer daring dark dash data dawn dead deal dear death debt deck deep deer defence
defense denim depressed desert dessert device dialogue diamond dice dill direct director
discuss disease dish division divorce doctor doll dollar donut door doubt dough doughnut dove
down dozen draft drain draught drive drum dual duck dull eager early earn earnest echo effect
eight either email empty encore ensure entrance envelope estimate except excuse exercise expect
export express extra eyes fail faint fair fairly fairy fall fantastic fare farther fast fasten
father favorite favour favourite fear february federal feed feel fennel fern ferry field fifty
fight fighting file fill find fine finish firm first fish fishing flag flame flat flavor
flavour flock floor flour flower flurry flute folk foot footwear force foreign forest formal
formerly forth forty forward fossil foul four fourth fowl frame free freeze friday frog fulfil
further garage garlic gate gecko giant glass glasses glue goal gold good goodbye gorilla grab
grain grammar grand granite graph grass grate gravel gray great greater green grey greyhound
grill group grow guard guest gull gunshot gust hail hair hairy half hamburger hammer handle
hangar harbor harbour hare harmony harp hart hate have hawk hazel heal hear heart heater heel
height heir helmet herb herd here hero heron hide high higher highway hill hilly hire hobby
hold hole holiday hollow holly home homophone honor honour horn horror horse hose hostel hour
house human humor humour hurry hurt husky hyacinth icon increase industry island isle jackal
jacket january jasmine jeans jelly jewel jewellery jewelry journey judgement judgment june just
justice kale kernel ketchup kettle keyboards kill king kite knead knee knew knife knight knit
knock knot know krill label labour ladybug lamb lamp land lane lasagna lasagne laser last late
laugh lawn lawyer lead leader leaf leak lean leash leave leek leisure lemon lemur lens leopard
less lessen lesson licence license licorice light like lily lime limited line linen link lion
list listen lite litre little live llama load lock loose lose lotus loyal luck lucky lynx
maggot magic magnet mail main major makeup male mallet mane manoeuvre manure mark marlin marry
marsh martial mask mast mastiff match matches matter mayo mayor meal mean meat medal meet melon
mend merry metal meteor meter metre middle might military milk mind minnow minute miss missed
mist mitten mobile modern mold monday money moon moor moose more morning moss mould mourning
moustache much mule murder muscle music mussel mustard muzzle nail national near neck need
needle neighbor neighbour neither nest news next nice nickel night noise noon northeast nose
notice nuts object offence offense often omelet online opal orange organise organize other pack
page painter pair pajamas palace pale palm parcel park parrot part party passed password past
paste path pause paws peace peach pear pearl pedal peel penny pepper perfect permit person
petal phone photo piano pick pickle pickup piece pilot pine pitch pitcher plain plane plant
plate please plough plow plum plumber point pointer polar polish poor port potato pound pour
practice practise praise present press pressure price princess principal principle privacy
prize produce professor profit program programme progress project protest purse pyjamas quack
quail quartz quay queue quick rabbit race racket rain rainy raise rare rather raven razor reach
read reader reading ready real realise realize receipt receive recognize record reed reef reel
refer refuse reign rein rest rhythm rice rich riddle rider right ring ripple rise risk road
roar robin rock rocky rode role roll roller roof room root roots rose rosy rough round route
router royal ruby rule rush saffron sail sailing sailor sale sales salmon salt same sand sandy
sauce saucer savings savour scarf scene scent schedule score screw screws seagull seal seam
seed seek seem seen sell seller senate sense separate serial series serve service sewing shade
shake shallow shampoo share sharp shearing shelf shield shin ship shoe shoes shop shore short
shorts show shower side sight sign silly similar sing single sink sister site size skilful skip
skull skylight sled slow smart smoke snow soap soar soccer sock socks solar sole some soon sore
sorry sour source spaniel spare spark sparrow speak speaker spicy sports spring sprinkle staff
stair stairs star stare station steak steal steel stem step stew steward still stir stitch
store stores storey stork story straight street subtle subway such suit suite sulfur sulphur
summer summit sundae sunday sunlight sunny sunrise sure surface survey suspect swan sweet sword
symbol taco tadpoles tail tailor tale talk tall tare tart teak teal team tear teddy tell temple
tenor terrible thanks theater theatre their theory there these theyre this thorn threw through
thumb thyme tick tide tied tiger timber tire toad toast today toilet tomato tonight tool touch
tough toward towel tower town trailer train travel traveler traveller tray tricky trim trip
triple trout true tune tunnel twig tyre tyres ugly valley value vase very vessel view violence
violinist visitor vote waist wait walk wall waltz warehouse warm waste watch wave weak weapon
wear weather weave week weekly weevil weigh weight welcome well whale wheel when where which
while whistle white whole wide wild will wind winter wire wise wish with wolf wonder wood work
world worm worn worst would wound wrap wrench wrestling wrist write writer writing wrong yacht
yawn yell yoghurt yogurt yolk young zebra zigzag zucchini
`
    .trim()
    .split(/\s+/),
);
it("uses 2048 distinct plain words with no one-letter variants", () => {
  expect(passcodeWords).toHaveLength(2048);
  expect(new Set(passcodeWords).size).toBe(2048);
  const vocabulary = new Set(passcodeWords);
  const seen = new Set<string>();
  for (const word of passcodeWords) {
    expect(word).toMatch(/^[a-z]{4,9}$/);
    expect(blocked.has(word), word).toBe(false);
    for (let i = 4; i <= word.length - 4; i++) {
      expect(vocabulary.has(word.slice(0, i)) && vocabulary.has(word.slice(i)), word).toBe(false);
    }
    const forms = new Set([
      word,
      ...Array.from(word, (_, i) => word.slice(0, i) + word.slice(i + 1)),
    ]);
    for (const form of forms) {
      if (seen.has(form)) throw new Error(word);
      seen.add(form);
    }
  }
});
it("normalizes the six words and compares only the salted verifier", async () => {
  const { passcode, hash } = await generatePasscode();
  const words = passcode.split("-");
  expect(words).toHaveLength(6);
  expect(words.every((w) => passcodeWords.includes(w))).toBe(true);
  expect(Buffer.from(hash, "base64")).toHaveLength(48);
  const wide = String.fromCharCode(passcode.charCodeAt(0) + 0xfee0);
  expect(
    await matchesPasscode(" - " + wide + words.join(" -  -- ").slice(1).toUpperCase() + " ", hash),
  ).toBe(true);
  expect(await matchesPasscode(passcode + "a", hash)).toBe(false);
});
it("stores a fresh 16-byte salt and the 32-byte scrypt result", async () => {
  const { passcode, hash } = await generatePasscode();
  const bytes = Buffer.from(hash, "base64");
  const salt = bytes.subarray(0, 16);
  const other = Buffer.from((await generatePasscode()).hash, "base64");
  expect(salt).not.toEqual(other.subarray(0, 16));
  expect(bytes.subarray(16)).toEqual(
    NodeCrypto.scryptSync(passcode.replaceAll("-", " "), salt, 32, {
      N: 32768,
      r: 8,
      p: 1,
      maxmem: 64 * 1024 * 1024,
    }),
  );
});
it("accepts dictated separators and invisible formatting only within the input limit", async () => {
  const { passcode, hash } = await generatePasscode();
  for (const separator of ["_", ".", ",", "\u2212"]) {
    expect(await matchesPasscode(passcode.replaceAll("-", separator), hash)).toBe(true);
  }
  expect(
    await matchesPasscode(passcode.split("").join("\u200b") + "\u200c\u200d\ufeff\u2060", hash),
  ).toBe(true);
  expect(await matchesPasscode(passcode.padEnd(256), hash)).toBe(true);
  expect(await matchesPasscode(passcode.padEnd(512, "\u200b"), hash)).toBe(true);
});
it("rejects empty and oversized input before normalization or scrypt as appropriate", async () => {
  const hash = Buffer.alloc(48).toString("base64");
  const scrypt = vi.mocked(NodeCrypto.scrypt);
  scrypt.mockClear();
  const normalize = vi.spyOn(String.prototype, "normalize");
  try {
    for (const raw of ["", "a".repeat(513), "\ufdfa".repeat(1365)]) {
      expect(await matchesPasscode(raw, hash)).toBe(false);
    }
    expect(normalize).not.toHaveBeenCalled();
    for (const raw of ["_.,", "\u200b", "a".repeat(257), "a".padEnd(257), "\ufdfa".repeat(16)]) {
      expect(await matchesPasscode(raw, hash)).toBe(false);
    }
    for (const stored of [null, undefined, "garbage", hash + "!"]) {
      expect(await matchesPasscode("valid input", stored)).toBe(false);
    }
    expect(scrypt).not.toHaveBeenCalled();
  } finally {
    normalize.mockRestore();
  }
  expect(await matchesPasscode("a".repeat(256), hash)).toBe(false);
  expect(scrypt).toHaveBeenCalledOnce();
});
