cask "m3-code" do
  version "0.1.104"
  sha256 "88ea3b000cca33d2305462031815bd45d506e39bea391207dfa18b886643a560"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
