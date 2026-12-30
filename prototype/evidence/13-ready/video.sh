set -eu
name=$1
out=${2:-data}
mkdir -p "$out"
# The second speaker's peak is 37.7 dB lower. Correct the playback track only.
gain="volume='if(lt(t,9),1.58,121)':eval=frame"
ffmpeg -hide_banner -loglevel error -n -f concat -safe 0 -i "data/$name/frames.txt" -f f32le -ar 16000 -ac 1 -i "data/$name/source.f32" -vf "fps=25,scale=1440:720:flags=lanczos" -af "$gain" -c:v libx264 -pix_fmt yuv420p -preset fast -crf 17 -c:a aac -b:a 96k -movflags faststart "$out/$name.mp4"
ffmpeg -hide_banner -loglevel error -n -i "$out/$name.mp4" -vf 'fps=8,scale=864:-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle' -loop 0 "$out/$name.gif"
ffprobe -v error -show_entries stream=codec_name,duration,width,height -of csv "$out/$name.mp4"
