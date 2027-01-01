cask "m3-code" do
  version "0.1.99"
  sha256 "3110307a483b883262e7d56b6f24c1846c1d7aae2812b1e7b6973d54e64e80cf"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
