cask "m3-code" do
  version "0.1.59"
  sha256 "e05f620758bacc62dbece4e97a84b55daaf6e648b6f49eec64118c7045cde441"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
