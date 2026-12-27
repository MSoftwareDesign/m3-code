cask "m3-code" do
  version "0.1.64"
  sha256 "e12124e0111781c69eaa45e82ab45ba2788c094504850f3c66f7e417dc909f5c"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
