// Windows XP resources indexed at https://github.com/bartekl1/windows-ui-assets.
// Pin both revision and bytes. The local app and its editorial URLs stay private.
const base = 'https://raw.githubusercontent.com/bartekl1/windows-ui-assets/21970f48b8f66b4d44742cb30388c1454512d681/';
const files = {
  "bliss": ["Wallpapers/Windows XP/Desktop/Bliss.bmp", "p/4Glx6bh1W6RgdNampnCH8mS6A4biRRX3n1k4jZMLs="],
  "desktop": ["Icons/Windows XP/ico/shell32.dll/ICON40_1.ico", "1Qrt0zrI0qgqrxrZw6n0SczPO5uYy5BMEpbcCIwmtsI="],
  "speaker": ["Icons/Windows XP/ico/shell32.dll/ICON277_1.ico", "R5FIvvVzZkwmJ6N8ZDdRoqZvfnndCvDWINtxx21SC2s="],
  "bin": ["Icons/Windows XP/ico/shell32.dll/ICON32_1.ico", "5f0Zh6veSA5FORq9aBh8v9ab2VCEALzRuxoTxskvUqw="],
  "people": ["Icons/Windows XP/ico/shell32.dll/ICON269_1.ico", "aFf3gmX0CnAWO4aYuvrGvR+TJTriX/1gzrOBKuaYTBk="],
  "folder": ["Icons/Windows XP/ico/shell32.dll/ICON4_1.ico", "xmVAF1FDw53W9v7xslX/KrbGNG/ha9jy0tluSM+DqsQ="],
  "computer": ["Icons/Windows XP/ico/shell32.dll/ICON16_1.ico", "u5zh4Ist147fQtfnse5w9ci2ZaQ0LuNoMgAb/aIBpP0="],
  "enter": ["Icons/Windows XP/ico/shell32.dll/ICON290_1.ico", "ojhgzG2Ku0x1yy8Lt67tZh4nZ/W/m3kGRsFry6Z2sZI="],
  "balloon": ["Sounds/Windows XP/Windows XP Balloon.wav", "yd6HqHto3XVPop8picJAlJrZsfBCPQGcpor82G4Qdjk="],
  "critical-stop": ["Sounds/Windows XP/Windows XP Critical Stop.wav", "G4ahuLe1kl+TRrZBFbC5J0ShQrBrCfRCY6V0GbwrtuY="],
  "default": ["Sounds/Windows XP/Windows XP Default.wav", "0EJkM8sVP4YPAjIECKGSJVh0K8PRcOtHcVGS/4amahY="],
  "ding": ["Sounds/Windows XP/Windows XP Ding.wav", "IPxZ2fhGvDK4mYgPrgh4IIhWcYt15hWFJjCLkAr4qb0="],
  "error": ["Sounds/Windows XP/Windows XP Error.wav", "S1HsGxsUiJvCws2tjIDa/JdNeLkpLDzLNE5E6TODysQ="],
  "exclamation": ["Sounds/Windows XP/Windows XP Exclamation.wav", "tXuOiBjEJEUspPuKuyGa4BwOMdsvlV4fhdn8taDav74="],
  "menu-command": ["Sounds/Windows XP/Windows XP Menu Command.wav", "2k/G+JF7l3JebehbtFtXTHiV7EZnLm60OaRiz9mUCsc="],
  "minimize": ["Sounds/Windows XP/Windows XP Minimize.wav", "l02muu5Bh8N+UUGGuZaREymIFAzKlUAlicb9wUF+WSY="],
  "recycle": ["Sounds/Windows XP/Windows XP Recycle.wav", "qKcCj5/pic3eYb8itz8P8jrikdv44Fa7CWgqdIfEmtc="],
  "restore": ["Sounds/Windows XP/Windows XP Restore.wav", "SA3qWxgI3WfFpZRuekfo5YLVyxx/3OSwNxQBV9oOyt8="],
  "start": ["Sounds/Windows XP/Windows XP Start.wav", "1XEqiWPrPh4YGyVkns/zCA7eicljUOsH59fK1CnpWeo="],
};

const pending = new Map();
async function read([path, hash]) {
  const url = new URL(path, base).href;
  const cache = await globalThis.caches?.open('hq-xp-v1').catch(() => null);
  const cached = await cache?.match(url);
  if (cached) return cached.blob();
  const response = await fetch(url, { credentials:'omit', referrerPolicy:'no-referrer',
    integrity:'sha256-'+hash, signal:AbortSignal.timeout(10000) });
  if (!response.ok) throw Error('Desktop resource unavailable');
  if (cache) await cache.put(url, response.clone()).catch(() => {});
  return response.blob();
}

export function asset(name) {
  if (!pending.has(name)) pending.set(name, read(files[name]).catch(() => null));
  return pending.get(name);
}

// All the controls already have local artwork for offline first use.
export function decorate() {
  for (const name of ['bliss','desktop','speaker','bin','people','folder','computer','enter']) {
    asset(name).then(blob => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      document.documentElement.style.setProperty('--xp-'+name, 'url("'+url+'")');
    });
  }
}
