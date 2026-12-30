import { readFile } from "node:fs/promises";
import { landmark } from "./landmarks.mjs";

// All artwork is rendered at build time. The illustrated foreground is chosen
// per city. Only the spacing of the background buildings varies by ID.
const horizon = {
  alpine: "M29 126L90 76L105 82L159 29L178 42L186 41L232 88L288 54L350 90V134H29Z",
  ridge: "M29 128L88 74L124 64L144 70L193 43L216 54L233 53L282 87L323 63L350 68V134H29Z",
  hills: "M27 129Q85 59 146 84T268 75L350 60V134H27Z",
  desert: "M38 132L72 112L105 108L117 83L126 83L130 70H156L167 96L196 109L301 62H350V134H38Z",
  park: "M32 129Q95 89 151 99T268 87L350 77V134H32Z",
  plains: "M44 131L99 113L188 107L293 94L350 89V134H44Z",
  lake: "M42 131Q109 63 193 97T350 76V134H42Z",
  bay: "M56 122L118 86L153 93L259 71L350 93V134H56Z",
  canal: "M53 128L91 103L164 107L216 94L350 107V134H53Z",
  river: "M41 130Q103 81 168 93T350 89V134H41Z",
  beach: "M46 130Q149 111 190 96T350 71V134H46Z",
};
const water = new Set(["alpine", "lake", "bay", "canal", "river", "beach"]);

function skyline(seed, start, height) {
  let line = "M" + (start-24) + " 134";
  for (let x = start; x < 350;) {
    seed = (seed * 16807) % 2147483647;
    const width = 6 + seed % 15;
    const y = 130 - Math.round((seed % height) * Math.min(1, (x-start+10)/82));
    line += "H" + x + "V" + y + "H" + Math.min(350, x+width);
    x += width;
  }
  return line + "V134Z";
}

export async function illustration({id, scene, skyline: landmarks}) {
  if (scene === "print") {
    return readFile(new URL(id === "san-francisco" ? "../../build/board-digest-bridge.svg" : id + ".svg", import.meta.url));
  }
  const features = landmarks.split(" ");
  if (features.length !== 3 || !Object.hasOwn(horizon,scene)) throw new Error("Invalid composition: " + id);
  const seed = [...id].reduce((value,c) => (value * 31 + c.charCodeAt(0)) % 1000003, 1);
  const sun = [155,181,240,269][seed % 4];
  const highrise = ["plains","bay","river","lake"].includes(scene);
  const sky = [
    '<circle cx="' + sun + '" cy="77" r="51" fill="#f7ae68"/>',
    '<path fill="#fffcf3" d="M58 79Q70 74 81 74Q101 57 123 72Q142 70 155 79ZM250 37Q262 32 269 33Q282 15 305 29Q321 28 341 37Z"/>',
    '<path fill="none" stroke="#93412c" stroke-width="1.8" stroke-linecap="round" d="M78 46Q84 45 87 50Q90 44 96 43M100 30Q105 29 108 34Q111 28 115 28M61 61Q66 60 68 64Q70 60 74 59"/>',
    '<path fill="#eab08a" d="' + horizon[scene] + '"/>',
    scene === "alpine" ? '<path fill="#fff4dc" d="M112 76L159 29L178 42L186 41L220 75L178 53L179 62L157 42L143 62L146 50Z"/>' : "",
    '<path fill="#d88661" d="' + skyline(seed,76,highrise ? 61 : 35) + '"/>',
    '<path fill="#bc6748" d="' + skyline(seed+31,52,highrise ? 39 : 23) + '"/>',
    landmark(features[0],120,0.90,"#9b4935"),
    landmark(features[1],211,1.13,"#79392e"),
    landmark(features[2],303,0.99,"#974630"),
    '<path fill="#65332b" d="' + skyline(seed+13,60,10) + '"/>',
    water.has(scene)
      ? '<path fill="#e9c9b0" d="M42 134H350V166H0L85 155L53 151L107 142Z"/><path stroke="#fff9ea" stroke-width="2" stroke-linecap="round" d="M92 139H131M157 143H222M232 140H248M135 151H185M201 156H253M303 146H328M170 162H202M86 159H112M286 160H350"/>'
      : '<path fill="#e6b38b" d="M27 134H350V166H0L61 157L40 154L90 144Z"/><path fill="#bb6950" d="M65 166Q125 142 240 150L350 136V166Z"/><path fill="#773a2e" d="M153 166Q251 146 350 155V166Z"/>',
    '<path fill="#753c30" d="M264 166Q284 156 299 157Q310 145 324 149Q340 138 350 140V166Z"/>',
  ];
  return Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="700" height="332" viewBox="0 0 350 166">' + sky.join("") + '</svg>');
}
