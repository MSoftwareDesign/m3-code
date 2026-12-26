cask "m3-code" do
  version "0.1.50"
  sha256 "509c3b09d6dfaf864410d40dfdf2302fe798e5408198085cc3cd3139a54635cf"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
