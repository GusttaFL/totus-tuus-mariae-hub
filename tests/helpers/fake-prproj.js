"use strict";
// Projeto do Premiere em miniatura, com o que o "Gravar seleção" precisa recortar.
const assert = require("node:assert/strict");
const zlib = require("zlib");
const SEC = 254016000000n;
const at = (s) => String(BigInt(Math.round(s * 1000)) * SEC / 1000n);

/** tracks: uma lista por trilha, de baixo para cima, com [id, nome, inicio, fim] em segundos. */
function project(tracks, audio) {
  const items = tracks.flat(), sound = audio || [[]];
  return zlib.gzipSync(Buffer.from(`<?xml version="1.0" encoding="UTF-8" ?>
<PremiereData Version="3">
	<Project ObjectRef="1"/>
	<Project ObjectID="1" ClassID="p" Version="45">
		<RootProjectItem ObjectURef="root"/>
	</Project>
	<RootProjectItem ObjectUID="root" ClassID="r" Version="1">
		<ProjectItemContainer Version="1">
			<Items Version="1">
				<Item Index="0" ObjectURef="cpi"/>
			</Items>
		</ProjectItemContainer>
	</RootProjectItem>
	<ClipProjectItem ObjectUID="cpi" ClassID="c" Version="1">
		<ProjectItem Version="1"><Name>TIMELINE</Name></ProjectItem>
		<MasterClip ObjectURef="mc"/>
	</ClipProjectItem>
	<MasterClip ObjectUID="mc" ClassID="m" Version="12">
		<Clips Version="1"><Clip Index="0" ObjectRef="43"/></Clips>
		<Name>TIMELINE</Name>
	</MasterClip>
	<VideoClip ObjectID="43" ClassID="v" Version="11">
		<Clip Version="18"><Source ObjectRef="61"/></Clip>
	</VideoClip>
	<VideoSequenceSource ObjectID="61" ClassID="s" Version="3">
		<SequenceSource Version="4"><Sequence ObjectURef="seq"/></SequenceSource>
		<OriginalDuration>999</OriginalDuration>
	</VideoSequenceSource>
	<Sequence ObjectUID="seq" ClassID="q" Version="12">
		<TrackGroups Version="1">
			<TrackGroup Version="1" Index="0"><First>228cda18</First><Second ObjectRef="95"/></TrackGroup>
			<TrackGroup Version="1" Index="1"><First>80b8e3d5</First><Second ObjectRef="96"/></TrackGroup>
		</TrackGroups>
		<Name>TIMELINE</Name>
	</Sequence>
	<VideoTrackGroup ObjectID="95" ClassID="g" Version="13">
		<TrackGroup Version="1">
			<Tracks Version="1">
${tracks.map((_, n) => `				<Track Index="${n}" ObjectURef="vt-${n}"/>`).join("\n")}
			</Tracks>
			<FrameRate>8467200000</FrameRate>
			<NextTrackID>9</NextTrackID>
		</TrackGroup>
		<FrameRect>0,0,1920,1080</FrameRect>
	</VideoTrackGroup>
	<AudioTrackGroup ObjectID="96" ClassID="g" Version="6">
		<TrackGroup Version="1">
			<Tracks Version="1">
${sound.map((_, n) => `				<Track Index="${n}" ObjectURef="at-${n}"/>`).join("\n")}
			</Tracks>
			<FrameRate>5292000</FrameRate>
			<NextTrackID>9</NextTrackID>
		</TrackGroup>
		<MasterTrack ObjectRef="97"/>
	</AudioTrackGroup>
	<AudioMixTrack ObjectID="97" ClassID="x" Version="4">
		<Inlet ObjectRef="98"/>
	</AudioMixTrack>
	<AudioTrackInlet ObjectID="98" ClassID="y" Version="4">
		<Sources Version="1">
${sound.map((_, n) => `			<Source Index="${n}" ObjectURef="at-${n}"/>`).join("\n")}
		</Sources>
	</AudioTrackInlet>
${[["Video", "vt", tracks], ["Audio", "at", sound]].flatMap(([T, uid, all]) => all.map((list, n) => `	<${T}ClipTrack ObjectUID="${uid}-${n}" ClassID="t" Version="1">
		<ClipTrack Version="2">
			<Track Version="4"><Index>${n}</Index><ID>${n + 2}</ID></Track>
			<ClipItems Version="3"><TrackItems Version="1">${list.map((c, k) => `<TrackItem Index="${k}" ObjectRef="${c[0]}"/>`).join("")}</TrackItems></ClipItems>
			<TransitionItems Version="3"></TransitionItems>
		</ClipTrack>
	</${T}ClipTrack>`)).join("\n")}
${items.map((i) => ["Video", ...i]).concat(sound.flat().map((i) => ["Audio", ...i])).map(([T, id, name, a, b]) => `	<${T}ClipTrackItem ObjectID="${id}" ClassID="i" Version="8">
		<ClipTrackItem Version="8">
			<TrackItem Version="4">
${a ? `				<Start>${at(a)}</Start>\n` : ""}				<End>${at(b)}</End>
			</TrackItem>
			<SubClip ObjectRef="${id + 500}"/>
		</ClipTrackItem>
	</${T}ClipTrackItem>
	<SubClip ObjectID="${id + 500}" ClassID="u" Version="6">
		<Name>${name}</Name>
	</SubClip>`).join("\n")}
</PremiereData>
`));
}

/** Põe no projeto grupos e transições como o Premiere 26.5.4 grava. trs: [id, inicio, fim, saindo, entrando]. */
function withExtras(file, groups, trs) {
  let xml = zlib.gunzipSync(file).toString();
  const refs = (ids) => `<TrackItems Version="1">${ids.map((id, n) => `<TrackItem Index="${n}" ObjectRef="${id}"/>`).join("")}</TrackItems>`;
  xml = xml.replace("		<TrackGroups Version", () => `		<PersistentGroupContainer Version="1">
			<LinkContainer Version="1">
			</LinkContainer>
			<Groups Version="1">${groups.map((_, n) => `<Group Index="${n}" ObjectRef="${900 + n}"/>`).join("")}</Groups>
		</PersistentGroupContainer>
		<TrackGroups Version`);
  for (const [id, a, b, out, into] of trs) {
    if (out) xml = xml.replace(`<SubClip ObjectRef="${out + 500}"/>`, (m) => m + `
			<TailTransition ObjectRef="${id}"/>`);
    if (into) xml = xml.replace(`<SubClip ObjectRef="${into + 500}"/>`, (m) => m + `
			<HeadTransition ObjectRef="${id}"/>`);
    xml = xml.replace("</PremiereData>", () => `	<VideoTransitionTrackItem ObjectID="${id}" ClassID="z" Version="4">
		<TrackItem Version="4">
			<Start>${at(a)}</Start>
			<End>${at(b)}</End>
		</TrackItem>
		<HasOutgoingClip>${Boolean(out)}</HasOutgoingClip>
		<HasIncomingClip>${Boolean(into)}</HasIncomingClip>
	</VideoTransitionTrackItem>
</PremiereData>`);
  }
  return zlib.gzipSync(Buffer.from(xml.replace("</PremiereData>", () => groups.map((ids, n) => `	<PersistentGroup ObjectID="${900 + n}" ClassID="w" Version="1">
		${refs(ids)}
	</PersistentGroup>
`).join("") + "</PremiereData>")));
}

/** O Premiere grava o dado binário no primeiro uso; nos seguintes, só a etiqueta com o mesmo BinaryHash. */
function withBinaries(file, uses) {
  let xml = zlib.gunzipSync(file).toString();
  for (const [clip, hash, data] of uses) {
    const tag = `<ModificationState Encoding="base64" BinaryHash="${hash}"`;
    xml = xml.replace(`<SubClip ObjectRef="${clip + 500}"/>`, (m) => m + "\n\t\t\t" + tag + (data ? `>${data}\n\t\t\t</ModificationState>` : "/>"));
  }
  return zlib.gzipSync(Buffer.from(xml));
}

const layer = (track, a, b, name) => ({ trackIndex: track, startTicks: at(a), endTicks: at(b), clipName: name });
/** O que ficou no arquivo: para cada trilha, os itens com nome e tempos em segundos. */
function content(xml, kind) {
  const T = kind || "Video", group = kind ? "96" : "95";
  const block = (tag, attr, id) => new RegExp(`<${tag} ${attr}="${id}"[\\s\\S]*?</${tag}>`).exec(xml)[0];
  const num = (s, tag) => { const m = new RegExp(`<${tag}>(\\d+)</${tag}>`).exec(s); return m ? Number(m[1]) / Number(SEC) : 0; };
  return [...block(T + "TrackGroup", "ObjectID", group).matchAll(/<Track Index="(\d+)" ObjectURef="([^"]+)"/g)].map((t, n) => {
    const track = block(T + "ClipTrack", "ObjectUID", t[2]);
    assert.deepEqual([Number(t[1]), /<Index>(\d+)<\/Index>/.exec(track)[1], /<ID>(\d+)<\/ID>/.exec(track)[1]], [n, String(n), String(n + 2)], "trilha renumerada");
    return [...track.matchAll(/<TrackItem Index="\d+" ObjectRef="(\d+)"/g)].map((i) => {
      const item = block(T + "ClipTrackItem", "ObjectID", i[1]);
      return [/<Name>([^<]*)</.exec(block("SubClip", "ObjectID", Number(i[1]) + 500))[1], num(item, "Start"), num(item, "End")];
    });
  });
}

/** Transforma o clipe "id" em uma sequência aninhada que tem os próprios clipes, como um Nest feito no Premiere. */
function withNested(file, id) {
  const xml = zlib.gunzipSync(file).toString().replace(new RegExp(`(<SubClip ObjectID="${id + 500}"[^>]*>)`), `$1
		<Clip ObjectRef="8001"/>`);
  return zlib.gzipSync(Buffer.from(xml.replace("</PremiereData>", `	<VideoClip ObjectID="8001" ClassID="v" Version="11">
		<Clip Version="18"><Source ObjectRef="8002"/></Clip>
	</VideoClip>
	<VideoSequenceSource ObjectID="8002" ClassID="s" Version="3">
		<SequenceSource Version="4"><Sequence ObjectURef="dentro"/></SequenceSource>
	</VideoSequenceSource>
	<Sequence ObjectUID="dentro" ClassID="q" Version="12">
		<TrackGroups Version="1">
			<TrackGroup Version="1" Index="0"><First>228cda18</First><Second ObjectRef="8003"/></TrackGroup>
		</TrackGroups>
		<Name>NEST</Name>
	</Sequence>
	<VideoTrackGroup ObjectID="8003" ClassID="g" Version="13">
		<TrackGroup Version="1">
			<Tracks Version="1">
				<Track Index="0" ObjectURef="vt-dentro"/>
			</Tracks>
		</TrackGroup>
	</VideoTrackGroup>
	<VideoClipTrack ObjectUID="vt-dentro" ClassID="t" Version="1">
		<ClipTrack Version="2">
			<ClipItems Version="3"><TrackItems Version="1"><TrackItem Index="0" ObjectRef="8004"/></TrackItems></ClipItems>
		</ClipTrack>
	</VideoClipTrack>
	<VideoClipTrackItem ObjectID="8004" ClassID="i" Version="8">
		<TrackItem Version="4"><Start>${at(90)}</Start><End>${at(95)}</End></TrackItem>
	</VideoClipTrackItem>
</PremiereData>`)));
}

module.exports = { withNested,  SEC, at, project, withExtras, withBinaries, layer, content };
