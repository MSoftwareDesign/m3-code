cask "m3-code" do
  version "0.1.96"
  sha256 "b385c6fcebe0a7d6c4b518db4eaeb1f0032085f71fcf37e6e135635fc6faa263"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
