cask "m3-code" do
  version "0.1.85"
  sha256 "100eb6885a11a3702c6d7070198e7213055161c68f833873d836e8262504189e"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
