cask "m3-code" do
  version "0.1.83"
  sha256 "5aebcc553b884b2df3a6646f320c813a220b204937789da2bbb73382bc4c6f20"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
